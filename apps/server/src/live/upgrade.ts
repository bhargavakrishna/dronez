import { STATUS_CODES, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { createKeyedLimiter } from './rateLimit'

/** Turns down a WebSocket handshake with a plain HTTP status. */
export function refuse(socket: Duplex, status: number): void {
  if (socket.destroyed) return
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** The caller's address. Only the entries added by our own proxies count; the rest is client-supplied. */
export function clientIp(req: IncomingMessage, proxyHops: number): string {
  const direct = req.socket.remoteAddress ?? ''
  if (proxyHops === 0) return direct
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((v) => v.trim()).filter(Boolean)
  return forwarded.at(-proxyHops) ?? forwarded[0] ?? direct
}

/** A whole command centre may share one address and reconnect together, so the burst is generous. */
const HANDSHAKES_PER_ADDRESS = { burst: 60, perSecond: 5 }
const MAX_PENDING_HANDSHAKES = 50

/** WebSocket handshakes bypass the HTTP rate limiter, so they get their own, applied before any database work. */
export function createHandshakeGuard(proxyHops: number) {
  const allowed = createKeyedLimiter(HANDSHAKES_PER_ADDRESS.burst, HANDSHAKES_PER_ADDRESS.perSecond)
  let pending = 0
  return async (req: IncomingMessage, socket: Duplex, handle: (url: URL) => Promise<void>): Promise<void> => {
    const path = req.url ?? '/'
    // Throwing here would take the whole process down, and nobody has signed in yet.
    if (!URL.canParse(path, 'http://local')) return refuse(socket, 400)
    const url = new URL(path, 'http://local')
    if (!allowed(clientIp(req, proxyHops))) return refuse(socket, 429)
    if (pending >= MAX_PENDING_HANDSHAKES) return refuse(socket, 503)
    pending += 1
    try {
      await handle(url)
    } finally {
      pending -= 1
    }
  }
}
