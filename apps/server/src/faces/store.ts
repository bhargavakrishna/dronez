import type { Assessment, Sighting, Subject } from '@dronez/contract'
import type { Db, Query } from '../db/db'
import { EMBEDDING_MODEL } from './models'
import type { MatchRecord } from './pipeline'
import type { GalleryHit } from './tracks'

const toVector = (v: readonly number[]): string => `[${v.join(',')}]`

interface SightingRow {
  readonly id: string
  readonly site_id: string
  readonly drone_id: string
  readonly subject_id: string
  readonly list: string
  readonly similarity: number
  readonly samples: number
  readonly status: Sighting['status']
  readonly first_seen: Date
  readonly last_seen: Date
  readonly lat: number | null
  readonly lon: number | null
  readonly assessment: Assessment | null
  readonly reviewed_by: string | null
}

const COLUMNS = `s.id, s.site_id, s.drone_id, s.subject_id, s.list, s.similarity, s.samples, s.status,
  s.first_seen, s.last_seen, s.lat, s.lon, s.assessment, s.reviewed_by`

const toSighting = (r: SightingRow): Sighting => ({
  id: r.id, siteId: r.site_id, droneId: r.drone_id, subjectId: r.subject_id, list: r.list,
  similarity: Math.min(1, Math.max(0, Number(r.similarity.toFixed(3)))),
  samples: r.samples, status: r.status,
  firstSeenAt: r.first_seen.getTime(), lastSeenAt: r.last_seen.getTime(),
  position: r.lat !== null && r.lon !== null ? { lat: r.lat, lon: r.lon } : null,
  assessment: r.assessment, reviewedBy: r.reviewed_by,
})

/**
 * Closest unexpired person on a watchlist this site was given. An exact scan: with an approximate
 * index the tenant and expiry filters could hide the right answer, and lists are small.
 */
export async function searchGallery(q: Query, siteId: string, embedding: readonly number[]): Promise<GalleryHit | null> {
  const [row] = await q<{ subject_id: string; list: string; similarity: number }>(
    `SELECT f.subject_id, w.name AS list, 1 - (f.embedding <=> $1::vector) AS similarity
       FROM subject_faces f
       JOIN subjects p ON p.tenant_id = f.tenant_id AND p.id = f.subject_id AND p.expires_at > now()
       JOIN site_watchlists sw ON sw.tenant_id = p.tenant_id AND sw.watchlist_id = p.watchlist_id AND sw.site_id = $2
       JOIN watchlists w ON w.tenant_id = p.tenant_id AND w.id = p.watchlist_id
      WHERE f.model = $3
      ORDER BY f.embedding <=> $1::vector LIMIT 1`,
    [toVector(embedding), siteId, EMBEDDING_MODEL],
  )
  return row ? { subjectId: row.subject_id, list: row.list, similarity: row.similarity } : null
}

export interface Enrolment {
  readonly id: string
  readonly watchlistId: string
  readonly legalBasis: string
  readonly createdBy: string
  readonly expiresAt: Date
  readonly embedding: readonly number[]
  readonly photo: Buffer
}

export async function enrol(q: Query, tenantId: string, e: Enrolment): Promise<'ok' | 'exists' | 'no-watchlist'> {
  if ((await q('SELECT FROM watchlists WHERE id = $1', [e.watchlistId])).length === 0) return 'no-watchlist'
  const added = await q(
    `INSERT INTO subjects (tenant_id, id, watchlist_id, legal_basis, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`,
    [tenantId, e.id, e.watchlistId, e.legalBasis, e.createdBy, e.expiresAt],
  )
  if (added.length === 0) return 'exists'
  await q('INSERT INTO subject_faces (tenant_id, subject_id, model, embedding, photo) VALUES ($1, $2, $3, $4::vector, $5)', [
    tenantId, e.id, EMBEDDING_MODEL, toVector(e.embedding), e.photo,
  ])
  return 'ok'
}

export async function listSubjects(q: Query): Promise<readonly Subject[]> {
  const rows = await q<{
    id: string; watchlist_id: string; watchlist_name: string; legal_basis: string
    created_by: string; created_at: Date; expires_at: Date
  }>(
    `SELECT p.*, w.name AS watchlist_name FROM subjects p
       JOIN watchlists w ON w.tenant_id = p.tenant_id AND w.id = p.watchlist_id ORDER BY p.created_at DESC LIMIT 1000`,
  )
  return rows.map((r) => ({
    id: r.id, watchlistId: r.watchlist_id, watchlistName: r.watchlist_name, legalBasis: r.legal_basis,
    createdBy: r.created_by, createdAt: r.created_at.getTime(), expiresAt: r.expires_at.getTime(),
  }))
}

/** The same person at the same site within this window is one sighting, so the queue is not flooded. */
const SAME_SIGHTING = `interval '10 minutes'`
/** Ruled out once is not ruled out for ever: only the same unbroken appearance stays quiet. */
const STILL_IN_VIEW = `interval '30 seconds'`

export function recordSighting(
  db: Db,
  where: { readonly tenantId: string; readonly siteId: string; readonly droneId: string },
  m: MatchRecord,
): Promise<{ readonly sighting: Sighting; readonly created: boolean }> {
  const { tenantId, siteId, droneId } = where
  return db.tenant(tenantId, async (q) => {
    await q('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${tenantId}/${siteId}/${m.hit.subjectId}`])
    // Once reviewed, the pictures the decision was based on are never replaced.
    const [seen] = await q<SightingRow>(
      `UPDATE sightings s SET last_seen = $3, lat = COALESCE($4, s.lat), lon = COALESCE($5, s.lon),
              samples = GREATEST(s.samples, $6), similarity = GREATEST(s.similarity, $7),
              original = CASE WHEN s.status = 'pending' AND $7 > s.similarity THEN $8 ELSE s.original END,
              enhanced = CASE WHEN s.status = 'pending' AND $7 > s.similarity THEN $9 ELSE s.enhanced END
        WHERE s.id = (SELECT id FROM sightings WHERE site_id = $1 AND subject_id = $2 AND last_seen > now() - ${SAME_SIGHTING}
                         AND (status <> 'rejected' OR last_seen > now() - ${STILL_IN_VIEW})
                       ORDER BY last_seen DESC LIMIT 1)
        RETURNING ${COLUMNS}`,
      [siteId, m.hit.subjectId, new Date(m.lastAt), m.position?.lat ?? null, m.position?.lon ?? null,
        m.samples, m.hit.similarity, m.original, m.enhanced],
    )
    if (seen) return { sighting: toSighting(seen), created: false }
    const [row] = await q<SightingRow>(
      `INSERT INTO sightings AS s (tenant_id, site_id, drone_id, subject_id, list, similarity, samples,
                                   first_seen, last_seen, lat, lon, original, enhanced)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING ${COLUMNS}`,
      [tenantId, siteId, droneId, m.hit.subjectId, m.hit.list, m.hit.similarity, m.samples, new Date(m.firstAt),
        new Date(m.lastAt), m.position?.lat ?? null, m.position?.lon ?? null, m.original, m.enhanced],
    )
    return { sighting: toSighting(row!), created: true }
  })
}

export const listSightings = async (q: Query, siteId: string): Promise<readonly Sighting[]> =>
  (
    await q<SightingRow>(`SELECT ${COLUMNS} FROM sightings s WHERE s.site_id = $1 ORDER BY s.last_seen DESC LIMIT 100`, [siteId])
  ).map(toSighting)

export async function getSighting(q: Query, id: string): Promise<Sighting | null> {
  const [row] = await q<SightingRow>(`SELECT ${COLUMNS} FROM sightings s WHERE s.id = $1`, [id])
  return row ? toSighting(row) : null
}

/** null = someone else already decided. */
export async function reviewSighting(q: Query, id: string, status: 'confirmed' | 'rejected', by: string): Promise<Sighting | null> {
  const [row] = await q<SightingRow>(
    `UPDATE sightings s SET status = $2, reviewed_by = $3, reviewed_at = now()
      WHERE s.id = $1 AND s.status = 'pending' RETURNING ${COLUMNS}`,
    [id, status, by],
  )
  return row ? toSighting(row) : null
}

export async function saveAssessment(q: Query, id: string, assessment: Assessment): Promise<Sighting | null> {
  const [row] = await q<SightingRow>(`UPDATE sightings s SET assessment = $2::jsonb WHERE s.id = $1 RETURNING ${COLUMNS}`, [
    id, JSON.stringify(assessment),
  ])
  return row ? toSighting(row) : null
}
