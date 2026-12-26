import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { commandSchema, WS_CLOSE, WS_PROTOCOL, WS_TOKEN_PREFIX, type ServerMessage } from '@dronez/contract'
import { WebSocket, WebSocketServer } from 'ws'
import { hashToken, type Auth, type Principal } from '../auth/sessions'
import type { Db } from '../db/db'
import { logger } from '../logger'
import { findSite, siteStates, toSite, type SiteRow } from '../tenancy/sites'
import type { Bus } from './bus'
import { executeCommand } from './commands'
import type { Hubs } from './hub'
import { createTokenBucket } from './rateLimit'
import { refuse } from './upgrade'

export const GATEWAY_LIMITS = {
  snapshotMs: 200,
  /** Also how long a signed-out or un-granted operator can keep a stream already open. */
  recheckMs: 5000,
  maxPayloadBytes: 4096,
  maxClients: 1000,
  maxPerTenant: 300,
  maxPerUser: 10,
  maxBufferedBytes: 1024 * 1024,
} as const

export interface Gateway {
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL): Promise<void>
  close(): void
}

const send = (ws: WebSocket, message: ServerMessage): void => {
  if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < GATEWAY_LIMITS.maxBufferedBytes) ws.send(JSON.stringify(message))
}

function parse(raw: string) {
  try {
    return commandSchema.safeParse(JSON.parse(raw))
  } catch {
    return commandSchema.safeParse(null)
  }
}

/** Operator consoles: GET /ws?site=<id>, session token in the WebSocket sub-protocol. */
export function createGateway(db: Db, bus: Bus, auth: Auth, hubs: Hubs, allowedOrigins: readonly string[]): Gateway {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: GATEWAY_LIMITS.maxPayloadBytes,
    handleProtocols: (p) => (p.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
  })

  const people = new Map<WebSocket, Principal>()
  const full = (p: Principal): boolean => {
    const colleagues = [...people.values()].filter((o) => o.tenantId === p.tenantId)
    const own = colleagues.filter((o) => o.operator.username === p.operator.username)
    return own.length >= GATEWAY_LIMITS.maxPerUser || colleagues.length >= GATEWAY_LIMITS.maxPerTenant
  }

  async function serve(ws: WebSocket, first: Principal, site: SiteRow): Promise<void> {
    let principal = first
    let alive = true
    let cleanup: (() => void)[] = []
    const end = (): void => {
      cleanup.forEach((c) => c())
      cleanup = []
    }
    ws.on('close', end)
    ws.on('error', () => ws.terminate())
    ws.on('pong', () => {
      alive = true
    })

    const { hub, release } = await hubs.acquire(principal.tenantId, site)
    if (ws.readyState !== WebSocket.OPEN) return release()
    const push = setInterval(() => send(ws, hub.snapshot()), GATEWAY_LIMITS.snapshotMs)
    const recheck = setInterval(() => {
      if (!alive) return ws.terminate()
      alive = false
      ws.ping()
      authorise(principal.tokenHash, site.id).then(
        (ok) => {
          if (typeof ok === 'string') return ws.close(ok === 'site' ? WS_CLOSE.unknownSite : WS_CLOSE.unauthorized)
          principal = ok.principal
        },
        // Cannot check = cannot keep serving; the console reconnects once the database is back.
        () => ws.terminate(),
      )
    }, GATEWAY_LIMITS.recheckMs)
    cleanup = [
      release, () => clearInterval(push), () => clearInterval(recheck),
      hub.onSighting((sighting) => send(ws, { type: 'sighting', sighting })),
    ]

    const bucket = createTokenBucket(10, 5)
    ws.on('message', (data) => {
      const fail = (message: string): void => send(ws, { type: 'error', message })
      if (!bucket.tryRemove()) return fail('Rate limit exceeded')
      const parsed = parse(data.toString())
      if (!parsed.success) return fail('Invalid command')
      executeCommand(db, bus, principal, hub, parsed.data).then(
        (problem) => problem && fail(problem),
        (error: unknown) => {
          logger.error('Command failed', { error: error instanceof Error ? error.message : String(error) })
          fail('The command could not be sent')
        },
      )
    })

    const states = await db.tenant(principal.tenantId, (q) => siteStates(q, site.id))
    send(ws, { type: 'welcome', site: toSite(site, states), operator: principal.operator })
    send(ws, hub.snapshot())
  }

  async function authorise(tokenHash: string, siteId: string): Promise<{ principal: Principal; site: SiteRow } | 'session' | 'site'> {
    const principal = await auth.resolve(tokenHash)
    if (!principal) return 'session'
    const site = await db.tenant(principal.tenantId, (q) => findSite(q, principal, siteId))
    return site ? { principal, site } : 'site'
  }

  return {
    async upgrade(req, socket, head, url) {
      if (!allowedOrigins.includes(req.headers.origin ?? '')) return refuse(socket, 403)
      const token = (req.headers['sec-websocket-protocol'] ?? '')
        .split(',')
        .map((v) => v.trim())
        .find((v) => v.startsWith(WS_TOKEN_PREFIX))
        ?.slice(WS_TOKEN_PREFIX.length)
      if (!token) return refuse(socket, 401)
      if (wss.clients.size >= GATEWAY_LIMITS.maxClients) return refuse(socket, 503)
      const ok = await authorise(hashToken(token), url.searchParams.get('site') ?? '')
      if (typeof ok === 'string') return refuse(socket, ok === 'site' ? 404 : 401)
      if (full(ok.principal)) return refuse(socket, 429)
      wss.handleUpgrade(req, socket, head, (ws) => {
        people.set(ws, ok.principal)
        ws.on('close', () => people.delete(ws))
        serve(ws, ok.principal, ok.site).catch((error: unknown) => {
          logger.error('Console stream failed', { error: error instanceof Error ? error.message : String(error) })
          ws.close(1011)
        })
      })
    },
    close: () => wss.clients.forEach((c) => c.terminate()),
  }
}
