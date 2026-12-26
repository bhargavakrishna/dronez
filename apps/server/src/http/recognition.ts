import { enrolRequestSchema, reviewRequestSchema, subjectIdSchema, type Sighting, type Watchlist } from '@dronez/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import sharp from 'sharp'
import { z } from 'zod'
import type { Principal } from '../auth/sessions'
import type { Query } from '../db/db'
import { cropRegion } from '../faces/enhance'
import { decodeImage, type FaceEngine } from '../faces/engine'
import { publishSighting } from '../faces/service'
import { enrol, getSighting, listSightings, listSubjects, reviewSighting } from '../faces/store'
import { audit } from '../tenancy/audit'
import { findSite } from '../tenancy/sites'
import { HttpError, parseBody, type RouteContext } from './app'

const DAY_MS = 86_400_000
const MIN_ENROL_FACE_PX = 80
const imageParams = z.object({ id: z.uuid(), kind: z.enum(['original', 'enhanced']) })
const idParams = z.object({ id: z.uuid() })
const subjectParams = z.object({ id: subjectIdSchema })

/** Exactly one clear face, or a message saying what is wrong with the photo. */
async function readEnrolmentPhoto(engine: FaceEngine, base64: string) {
  const image = await decodeImage(Buffer.from(base64, 'base64'), 1920).catch(() => {
    throw new HttpError(422, 'That file is not a readable JPEG, PNG or WebP photo')
  })
  const faces = await engine.detect(image)
  if (faces.length === 0) throw new HttpError(422, 'No face found. Use a clear, front-facing photo.')
  if (faces.length > 1) throw new HttpError(422, 'More than one face found. Crop the photo to one person.')
  const face = faces[0]!
  if (Math.max(face.w, face.h) < MIN_ENROL_FACE_PX) throw new HttpError(422, 'The face is too small. Use a closer photo.')
  const embedding = await engine.embed(image, face.landmarks)
  // Keep only the face: the rest of the photo, and its metadata, are not needed.
  const photo = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
    .extract(cropRegion(image, face))
    .resize({ width: 400, withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer()
  return { embedding, photo }
}

const sendJpeg = (reply: FastifyReply, bytes: Uint8Array): FastifyReply => reply.type('image/jpeg').send(Buffer.from(bytes))

export function registerRecognitionRoutes(app: FastifyInstance, { db, bus, engine, require }: RouteContext): void {
  /** The sighting, if it is at a site this user may see. */
  const visibleSighting = async (q: Query, p: Principal, id: string): Promise<Sighting> => {
    const sighting = await getSighting(q, id)
    if (!sighting || !(await findSite(q, p, sighting.siteId))) throw new HttpError(404, 'Unknown sighting')
    return sighting
  }

  app.get('/api/watchlists', async (req) => {
    const p = await require(req, 'admin')
    const watchlists = await db.tenant(p.tenantId, (q) =>
      q<Watchlist>(
        `SELECT w.id, w.name, (SELECT count(*)::int FROM subjects s WHERE s.watchlist_id = w.id) AS subjects
           FROM watchlists w ORDER BY w.name`,
      ),
    )
    return { watchlists }
  })

  app.get('/api/subjects', async (req) => {
    const p = await require(req, 'admin')
    return { subjects: await db.tenant(p.tenantId, listSubjects) }
  })

  const enrolLimits = {
    bodyLimit: 8 * 1024 * 1024 + 4096,
    config: { rateLimit: { max: 30, timeWindow: 60_000 } },
    // Before the body is read: a stranger must not make the server buffer 8 MB.
    preParsing: async (req: FastifyRequest) => void (await require(req, 'admin')),
  }
  app.post('/api/subjects', enrolLimits, async (req, reply) => {
    const p = await require(req, 'admin')
    if (!engine) throw new HttpError(503, 'Face recognition is not installed on this server')
    const body = parseBody(enrolRequestSchema, req.body)
    const { embedding, photo } = await readEnrolmentPhoto(engine, body.photo)
    const result = await db.tenant(p.tenantId, async (q) => {
      const outcome = await enrol(q, p.tenantId, {
        id: body.id, watchlistId: body.watchlistId, legalBasis: body.legalBasis, createdBy: p.operator.username,
        expiresAt: new Date(Date.now() + body.expiresInDays * DAY_MS), embedding, photo,
      })
      if (outcome === 'ok') {
        const { id, watchlistId, legalBasis, expiresInDays } = body
        await audit(q, p.tenantId, p.operator.username, 'subject_enrolled', { id, watchlistId, legalBasis, expiresInDays })
      }
      return outcome
    })
    if (result === 'exists') throw new HttpError(409, 'That reference is already enrolled')
    if (result === 'no-watchlist') throw new HttpError(404, 'Unknown watchlist')
    return reply.code(201).send({ ok: true })
  })

  /** Also erases the person's sightings and their pictures. */
  app.delete('/api/subjects/:id', async (req) => {
    const p = await require(req, 'admin')
    const { id } = parseBody(subjectParams, req.params)
    await db.tenant(p.tenantId, async (q) => {
      if ((await q('DELETE FROM subjects WHERE id = $1 RETURNING id', [id])).length === 0) throw new HttpError(404, 'Unknown subject')
      await audit(q, p.tenantId, p.operator.username, 'subject_deleted', { id })
    })
    return { ok: true }
  })

  app.get<{ Params: { site: string } }>('/api/sites/:site/sightings', async (req) => {
    const p = await require(req)
    return db.tenant(p.tenantId, async (q) => {
      if (!(await findSite(q, p, req.params.site))) throw new HttpError(404, 'Unknown site')
      return { sightings: await listSightings(q, req.params.site) }
    })
  })

  app.get('/api/sightings/:id/image/:kind', async (req, reply) => {
    const p = await require(req)
    const { id, kind } = parseBody(imageParams, req.params)
    const [row] = await db.tenant(p.tenantId, async (q) => {
      await visibleSighting(q, p, id)
      await audit(q, p.tenantId, p.operator.username, 'sighting_viewed', { id, picture: kind })
      return q<{ image: Uint8Array }>(`SELECT ${kind === 'original' ? 'original' : 'enhanced'} AS image FROM sightings WHERE id = $1`, [id])
    })
    return sendJpeg(reply, row!.image)
  })

  /** The enrolled photo, reachable only through a sighting the operator has to judge. */
  app.get('/api/sightings/:id/reference', async (req, reply) => {
    const p = await require(req, 'operator', 'admin')
    const { id } = parseBody(idParams, req.params)
    const [row] = await db.tenant(p.tenantId, async (q) => {
      const s = await visibleSighting(q, p, id)
      await audit(q, p.tenantId, p.operator.username, 'sighting_viewed', { id, picture: 'reference' })
      return q<{ photo: Uint8Array }>('SELECT photo FROM subject_faces WHERE subject_id = $1', [s.subjectId])
    })
    if (!row) throw new HttpError(404, 'No photo on file')
    return sendJpeg(reply, row.photo)
  })

  app.post('/api/sightings/:id/review', async (req) => {
    const p = await require(req, 'operator', 'admin')
    const { id } = parseBody(idParams, req.params)
    const { status } = parseBody(reviewRequestSchema, req.body)
    const reviewed = await db.tenant(p.tenantId, async (q) => {
      const before = await visibleSighting(q, p, id)
      const after = await reviewSighting(q, id, status, p.operator.username)
      if (!after) throw new HttpError(409, `Already ${before.status === 'pending' ? 'reviewed' : before.status} by someone else`)
      await audit(q, p.tenantId, p.operator.username, 'sighting_reviewed', { id, subject: after.subjectId, status })
      return after
    })
    publishSighting(bus, p.tenantId, reviewed)
    return { sighting: reviewed }
  })
}
