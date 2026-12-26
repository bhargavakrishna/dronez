import { DRONE_ID_PATTERN } from '@dronez/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { hashToken, newToken } from '../auth/sessions'
import { channels } from '../live/bus'
import { logger } from '../logger'
import { findSite } from '../tenancy/sites'
import { HttpError, parseBody, type RouteContext } from './app'

const TICKET_TTL_MS = 30_000
/** Two workstations with four cameras each. */
const MAX_PER_USER = 8
const MAX_PER_TENANT = 60
const MAX_STREAMS = 200
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024
const RECHECK_MS = 5000

const ticketRequest = z.object({
  siteId: z.string().regex(/^[a-z0-9-]{2,40}$/),
  droneId: z.string().regex(DRONE_ID_PATTERN),
})

/** Real camera frames as MJPEG. <img> cannot send a header, so it opens with a single-use ticket. */
export function registerVideoRoutes(app: FastifyInstance, { db, bus, auth, require }: RouteContext): void {
  type Stream = { readonly tenantId: string; readonly username: string; end(): void }
  let open: readonly Stream[] = []

  const droneVisible = async (tokenHash: string, siteId: string, droneId: string) => {
    const p = await auth.resolve(tokenHash)
    if (!p) return null
    return db.tenant(p.tenantId, async (q) => {
      if (!(await findSite(q, p, siteId))) return null
      return (await q('SELECT FROM drones WHERE id = $1 AND site_id = $2', [droneId, siteId])).length ? p : null
    })
  }

  app.post('/api/video/ticket', async (req) => {
    const p = await require(req)
    const { siteId, droneId } = parseBody(ticketRequest, req.body)
    if (!(await droneVisible(p.tokenHash, siteId, droneId))) throw new HttpError(404, 'Unknown site or drone')
    const ticket = newToken()
    const expiresAt = Date.now() + TICKET_TTL_MS
    await db.system((q) =>
      q('INSERT INTO video_tickets (ticket_hash, token_hash, site_id, drone_id, expires_at) VALUES ($1, $2, $3, $4, $5)', [
        hashToken(ticket), p.tokenHash, siteId, droneId, new Date(expiresAt),
      ]),
    )
    return { ticket, expiresAt, url: `/api/video/stream?ticket=${ticket}` }
  })

  app.get<{ Querystring: { ticket?: string } }>('/api/video/stream', async (req, reply) => {
    const [t] = await db.system((q) =>
      q<{ token_hash: string; site_id: string; drone_id: string }>(
        'DELETE FROM video_tickets WHERE ticket_hash = $1 AND expires_at > now() RETURNING token_hash, site_id, drone_id',
        [hashToken(String(req.query.ticket ?? ''))],
      ),
    )
    const p = t ? await droneVisible(t.token_hash, t.site_id, t.drone_id) : null
    if (!t || !p) throw new HttpError(401, 'Invalid or expired stream ticket')
    const ofTenant = open.filter((s) => s.tenantId === p.tenantId)
    const mine = ofTenant.filter((s) => s.username === p.operator.username)
    // Opening one camera too many retires that operator's oldest stream.
    if (mine.length >= MAX_PER_USER) mine[0]!.end()
    else if (ofTenant.length >= MAX_PER_TENANT || open.length >= MAX_STREAMS) throw new HttpError(503, 'Too many video streams open')

    reply.hijack()
    const res = reply.raw
    res.writeHead(200, {
      ...(reply.getHeaders() as Record<string, string>),
      'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
      Connection: 'close',
    })
    // Sends headers now, so the browser waits for the first picture instead of timing out.
    res.write('--frame\r\n')
    let unsubscribe = (): void => undefined
    let ended = false
    const end = (): void => {
      if (ended) return
      ended = true
      clearInterval(recheck)
      unsubscribe()
      open = open.filter((s) => s.end !== end)
      res.destroy()
    }
    const recheck = setInterval(() => {
      droneVisible(t.token_hash, t.site_id, t.drone_id).then((ok) => !ok && end(), end)
    }, RECHECK_MS)
    open = [...open, { tenantId: p.tenantId, username: p.operator.username, end }]
    res.once('close', end)
    // The viewer may have left while the ticket was being checked.
    if (res.destroyed) return end()
    try {
      unsubscribe = await bus.subscribe(channels.frames(p.tenantId, t.drone_id), (jpeg) => {
        // A viewer on a slow link skips pictures and stays live rather than falling behind.
        if (ended || res.writableLength > MAX_BUFFERED_BYTES) return
        res.write(`Content-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`)
        res.write(jpeg)
        res.write('\r\n--frame\r\n')
      })
      if (ended) unsubscribe()
    } catch (error) {
      logger.error('Video stream failed', { error: error instanceof Error ? error.message : String(error) })
      end()
    }
  })
}
