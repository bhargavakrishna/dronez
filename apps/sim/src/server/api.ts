import type { IncomingMessage, ServerResponse } from 'node:http'
import { loginRequestSchema, type Operator } from '@dronez/contract'
import { logger } from '../logger'
import type { OperatorDirectory } from '../auth/operators'
import type { Session, SessionStore } from '../auth/sessions'
import type { SiteRegistry } from '../sites/registry'
import { isAllowedOrigin } from './protocol'
import { createTokenBucket, type TokenBucket } from './rateLimit'
import type { TicketStore } from '../video/tickets'
import { createVideoRoutes } from './video'
import type { LocalClip } from '../media/library'
import { createMediaRoutes } from './media'

export interface ApiDeps {
  readonly operators: OperatorDirectory
  readonly sessions: SessionStore
  readonly registry: SiteRegistry
  readonly allowedOrigins: readonly string[]
  readonly tickets: TicketStore
  /** Recorded footage the console can play as a camera source. */
  readonly media?: readonly LocalClip[]
}

export const API_LIMITS = {
  maxBodyBytes: 4 * 1024,
  /** Per client address: 5 attempts, then one every 12 s. */
  loginBurst: 5,
  loginPerS: 1 / 12,
  maxTrackedClients: 10_000,
} as const

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra })
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    let tooLarge = false
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (tooLarge) return // drain and discard, so the client still gets a 413 response
      if (size > API_LIMITS.maxBodyBytes) {
        tooLarge = true
        chunks.length = 0
        reject(new Error('too large'))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export const bearerToken = (req: IncomingMessage): string | null => {
  const h = req.headers.authorization
  return h?.startsWith('Bearer ') ? h.slice(7).trim() || null : null
}

const publicOperator = (o: Operator): Operator => ({ username: o.username, displayName: o.displayName, role: o.role })

/** HTTP API: POST /api/login, POST /api/logout, GET /api/session, GET /api/sites. */
export function createApiHandler(deps: ApiDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const video = createVideoRoutes(deps, send)
  const media = createMediaRoutes({ sessions: deps.sessions, clips: deps.media ?? [] }, send)
  const buckets = new Map<string, TokenBucket>()
  const bucketFor = (ip: string): TokenBucket => {
    if (buckets.size > API_LIMITS.maxTrackedClients) buckets.clear()
    const existing = buckets.get(ip)
    if (existing) return existing
    const b = createTokenBucket(API_LIMITS.loginBurst, API_LIMITS.loginPerS)
    buckets.set(ip, b)
    return b
  }

  const authed = (req: IncomingMessage): Session | null => {
    const token = bearerToken(req)
    return token ? deps.sessions.get(token) : null
  }

  async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!bucketFor(req.socket.remoteAddress ?? 'unknown').tryRemove()) {
      return send(
        res,
        429,
        { error: 'Too many sign-in attempts. Wait a minute and try again.' },
        { 'Retry-After': '60' },
      )
    }
    const body = await readBody(req) // a too-large body propagates to the 413 handler
    let raw: unknown
    try {
      raw = JSON.parse(body)
    } catch {
      return send(res, 400, { error: 'Malformed request' })
    }
    const parsed = loginRequestSchema.safeParse(raw)
    if (!parsed.success) return send(res, 400, { error: 'Username and password are required' })
    const operator = deps.operators.authenticate(parsed.data.username, parsed.data.password)
    if (!operator) {
      logger.warn('Failed sign-in', { username: parsed.data.username })
      return send(res, 401, { error: 'Invalid username or password' })
    }
    const session = deps.sessions.issue(operator)
    logger.info('Operator signed in', { username: operator.username, role: operator.role })
    send(res, 200, { token: session.token, operator: publicOperator(operator), expiresAt: session.expiresAt })
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = req.headers.origin
    // Browsers always send Origin cross-site; reject foreign pages outright.
    if (origin !== undefined && !isAllowedOrigin(origin, deps.allowedOrigins))
      return send(res, 403, { error: 'Origin not allowed' })
    const cors: Record<string, string> = origin
      ? {
          'Access-Control-Allow-Origin': origin,
          Vary: 'Origin',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST',
        }
      : {}
    Object.entries(cors).forEach(([k, v]) => res.setHeader(k, v))
    if (req.method === 'OPTIONS') return send(res, 204, {})

    const url = new URL(req.url ?? '/', 'http://local')
    const path = url.pathname
    if (path === '/api/login' && req.method === 'POST') return login(req, res)
    // <img> cannot send headers: the stream authenticates with its single-use ticket instead.
    if (path === '/api/video/stream' && req.method === 'GET') return video.stream(req, res, url)
    if (path === '/api/media/stream' && (req.method === 'GET' || req.method === 'HEAD'))
      return media.stream(req, res, url)

    const session = authed(req)
    if (path === '/api/logout' && req.method === 'POST') {
      if (session) deps.sessions.revoke(session.token)
      return send(res, 200, { ok: true })
    }
    if (!path.startsWith('/api/')) return send(res, 404, { error: 'Not found' })
    if (!session) return send(res, 401, { error: 'Sign in required' })
    if (path === '/api/session' && req.method === 'GET') {
      return send(res, 200, { operator: publicOperator(session.operator), expiresAt: session.expiresAt })
    }
    if (path === '/api/sites' && req.method === 'GET') return send(res, 200, { sites: deps.registry.list() })
    if (path === '/api/media' && req.method === 'GET') return media.list(res)
    if ((path === '/api/video/ticket' || path === '/api/media/ticket') && req.method === 'POST') {
      let raw: unknown
      try {
        raw = JSON.parse(await readBody(req))
      } catch (error) {
        if (error instanceof Error && error.message === 'too large') throw error
        return send(res, 400, { error: 'Malformed request' })
      }
      return path === '/api/media/ticket' ? media.issueTicket(res, session, raw) : video.issueTicket(res, session, raw)
    }
    send(res, 404, { error: 'Not found' })
  }

  return (req, res) => {
    route(req, res).catch((error: unknown) => {
      logger.error('API request failed', { error: error instanceof Error ? error.message : String(error) })
      if (res.headersSent) return
      const tooLarge = error instanceof Error && error.message === 'too large'
      send(
        res,
        tooLarge ? 413 : 500,
        { error: tooLarge ? 'Request too large' : 'Request failed' },
        { Connection: 'close' },
      )
    })
  }
}
