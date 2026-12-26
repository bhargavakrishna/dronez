import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { DRONE_ID_PATTERN } from '@dronez/contract'
import { logger } from '../logger'
import type { Session, SessionStore } from '../auth/sessions'
import type { SiteRegistry } from '../sites/registry'
import { droneHeadingRad, gimbalOf } from '../swarm/swarm'
import { encodeJpeg } from '../video/jpeg'
import { renderFrame, type CameraMode } from '../video/render'
import type { TicketStore } from '../video/tickets'

export const VIDEO_LIMITS = {
  fps: 8,
  width: 320,
  height: 240,
  quality: 70,
  maxStreams: 8,
  maxStreamsPerSession: 3,
  /** A viewer this far behind skips frames instead of buffering without bound. */
  maxBufferedBytes: 512 * 1024,
  sessionCheckMs: 2000,
  /** A viewer that has not drained its buffer for this long is gone (e.g. a proxy kept the socket). */
  stalledMs: 5000,
} as const

export interface VideoDeps {
  readonly registry: SiteRegistry
  readonly sessions: SessionStore
  readonly tickets: TicketStore
}

const ticketRequest = z.object({
  siteId: z.string().regex(/^[a-z0-9-]{2,40}$/),
  droneId: z.string().regex(DRONE_ID_PATTERN),
})

type Send = (res: ServerResponse, status: number, body: unknown) => void

/** Simulated camera video per drone, as MJPEG (multipart/x-mixed-replace) like an IP camera. */
export function createVideoRoutes(deps: VideoDeps, send: Send) {
  /** Open streams per session, oldest first; each entry ends its stream. */
  const perSession = new Map<string, (() => void)[]>()
  const liveCount = (): number => [...perSession.values()].reduce((n, l) => n + l.length, 0)

  function issueTicket(res: ServerResponse, session: Session, raw: unknown): void {
    const parsed = ticketRequest.safeParse(raw)
    if (!parsed.success) return send(res, 400, { error: 'siteId and droneId are required' })
    const site = deps.registry.get(parsed.data.siteId)
    if (!site?.engine.state().drones.some((d) => d.id === parsed.data.droneId)) {
      return send(res, 404, { error: 'Unknown site or drone' })
    }
    const t = deps.tickets.issue({ sessionToken: session.token, ...parsed.data })
    send(res, 200, { ...t, url: `/api/video/stream?ticket=${encodeURIComponent(t.ticket)}` })
  }

  function stream(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const ticket = deps.tickets.redeem(url.searchParams.get('ticket') ?? '')
    if (!ticket || !deps.sessions.get(ticket.sessionToken))
      return send(res, 401, { error: 'Invalid or expired stream ticket' })
    const site = deps.registry.get(ticket.siteId)
    if (!site) return send(res, 404, { error: 'Unknown site' })
    const mine = perSession.get(ticket.sessionToken) ?? []
    // Same operator opening another camera: retire their oldest stream rather than refuse.
    if (mine.length >= VIDEO_LIMITS.maxStreamsPerSession) mine[0]?.()
    if (liveCount() >= VIDEO_LIMITS.maxStreams) return send(res, 503, { error: 'Too many video streams open' })
    const mode: CameraMode = url.searchParams.get('mode') === 'thermal' ? 'thermal' : 'eo'
    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Connection: 'close',
    })

    let lastSessionCheck = Date.now()
    let stalledSince: number | null = null
    let ended = false
    const end = (): void => {
      if (ended) return
      ended = true
      clearInterval(timer)
      const list = (perSession.get(ticket.sessionToken) ?? []).filter((e) => e !== end)
      if (list.length === 0) perSession.delete(ticket.sessionToken)
      else perSession.set(ticket.sessionToken, list)
      res.end()
      res.socket?.destroy()
    }
    const frame = (): void => {
      if (Date.now() - lastSessionCheck > VIDEO_LIMITS.sessionCheckMs) {
        lastSessionCheck = Date.now()
        if (!deps.sessions.get(ticket.sessionToken)) return end()
      }
      if (res.writableLength > VIDEO_LIMITS.maxBufferedBytes) {
        stalledSince ??= Date.now()
        if (Date.now() - stalledSince > VIDEO_LIMITS.stalledMs) end()
        return
      }
      stalledSince = null
      const { swarm, objects, scene } = site.engine.world()
      const drone = swarm.drones.find((d) => d.id === ticket.droneId)
      if (!drone) return end()
      try {
        const rgb = renderFrame(
          {
            position: drone.position,
            headingRad: droneHeadingRad(drone, swarm),
            gimbal: gimbalOf(swarm, drone.id),
            objects,
            scene,
            mode,
            timeS: swarm.timeS,
          },
          VIDEO_LIMITS.width,
          VIDEO_LIMITS.height,
        )
        const jpg = encodeJpeg(rgb, VIDEO_LIMITS.width, VIDEO_LIMITS.height, VIDEO_LIMITS.quality)
        res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`)
        res.write(jpg)
        res.write('\r\n')
      } catch (error) {
        logger.error('Video frame failed', { error: error instanceof Error ? error.message : String(error) })
        end()
      }
    }
    const timer = setInterval(frame, 1000 / VIDEO_LIMITS.fps)
    perSession.set(ticket.sessionToken, [...(perSession.get(ticket.sessionToken) ?? []), end])
    res.once('close', end)
    frame()
  }

  return { issueTicket, stream, liveStreams: liveCount }
}
