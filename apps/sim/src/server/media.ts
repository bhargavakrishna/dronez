import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import type { Session, SessionStore } from '../auth/sessions'
import { publicClip, type LocalClip } from '../media/library'

export const MEDIA_LIMITS = {
  ticketTtlMs: 60 * 60_000,
  maxTickets: 2000,
  /** Largest single range served, so one request cannot pin a huge read. */
  maxChunkBytes: 4 * 1024 * 1024,
} as const

export interface MediaDeps {
  readonly sessions: SessionStore
  readonly clips: readonly LocalClip[]
}

interface MediaTicket {
  readonly sessionToken: string
  readonly clipId: string
  readonly expiresAt: number
}

type Send = (res: ServerResponse, status: number, body: unknown) => void

const ticketRequest = z.object({ clipId: z.string().regex(/^[a-z0-9-]{2,40}$/) })

/** Parses a single `bytes=a-b` range; null = whole file, 'bad' = unsatisfiable. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'bad'
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1])
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (start > end || start >= size) return 'bad'
  return { start, end: Math.min(end, start + MEDIA_LIMITS.maxChunkBytes - 1) }
}

/**
 * Recorded footage (GET /api/media, POST /api/media/ticket, GET /api/media/stream). A <video>
 * cannot send a bearer header and makes many range requests, so it uses a session-bound ticket
 * that stays valid for an hour, or until the operator signs out.
 */
export function createMediaRoutes(deps: MediaDeps, send: Send, now: () => number = Date.now) {
  const tickets = new Map<string, MediaTicket>()
  const byId = new Map(deps.clips.map((c) => [c.id, c]))

  const list = (res: ServerResponse): void => send(res, 200, { clips: deps.clips.map(publicClip) })

  function issueTicket(res: ServerResponse, session: Session, raw: unknown): void {
    const parsed = ticketRequest.safeParse(raw)
    if (!parsed.success) return send(res, 400, { error: 'clipId is required' })
    if (!byId.has(parsed.data.clipId)) return send(res, 404, { error: 'Unknown clip' })
    if (tickets.size >= MEDIA_LIMITS.maxTickets) tickets.forEach((t, k) => t.expiresAt <= now() && tickets.delete(k))
    if (tickets.size >= MEDIA_LIMITS.maxTickets) return send(res, 503, { error: 'Too many open clips' })
    const ticket = randomBytes(24).toString('base64url')
    const expiresAt = now() + MEDIA_LIMITS.ticketTtlMs
    tickets.set(ticket, { sessionToken: session.token, clipId: parsed.data.clipId, expiresAt })
    send(res, 200, { expiresAt, url: `/api/media/stream?ticket=${encodeURIComponent(ticket)}` })
  }

  function stream(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const key = url.searchParams.get('ticket') ?? ''
    const t = tickets.get(key)
    if (!t || t.expiresAt <= now() || !deps.sessions.get(t.sessionToken)) {
      tickets.delete(key)
      return send(res, 401, { error: 'Invalid or expired media ticket' })
    }
    const clip = byId.get(t.clipId)
    if (!clip) return send(res, 404, { error: 'Unknown clip' })
    const range = parseRange(req.headers.range, clip.sizeBytes)
    const headers = {
      'Content-Type': clip.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    }
    if (range === 'bad') {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${clip.sizeBytes}` })
      return void res.end()
    }
    const { start, end } = range ?? { start: 0, end: clip.sizeBytes - 1 }
    res.writeHead(range ? 206 : 200, {
      ...headers,
      'Content-Length': String(end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${clip.sizeBytes}` } : {}),
    })
    if (req.method === 'HEAD') return void res.end()
    const file = createReadStream(clip.path, { start, end })
    file.on('error', () => res.destroy())
    res.on('close', () => file.destroy())
    file.pipe(res)
  }

  return { list, issueTicket, stream }
}
