import { createServer, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WS_CLOSE, WS_PROTOCOL, WS_TOKEN_PREFIX, type ServerMessage } from '@dronez/contract'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { logger } from '../logger'
import type { Session } from '../auth/sessions'
import type { LiveSite } from '../sites/registry'
import { createApiHandler, type ApiDeps } from './api'
import { isAllowedOrigin, parseCommand } from './protocol'
import { createTokenBucket } from './rateLimit'
import { createTicketStore } from '../video/tickets'

/** Stream tickets only need to survive the hop from fetch() to <img src>. */
const STREAM_TICKET_TTL_MS = 30_000

export interface ServerOptions {
  readonly host: string
  readonly port: number
  readonly allowedOrigins: readonly string[]
  readonly tickHz: number
  readonly broadcastHz: number
}

export interface RunningServer {
  readonly port: number
  close(): Promise<void>
}

export const SERVER_LIMITS = {
  /** Inbound frames are tiny JSON commands; anything bigger is hostile or a bug. */
  maxPayloadBytes: 4 * 1024,
  maxClients: 64,
  commandBurst: 10,
  commandsPerS: 5,
  /** Consecutive rate-limit violations before the socket is dropped. */
  maxViolations: 20,
  /** A client this far behind is skipped for the frame rather than buffered without bound. */
  maxBufferedBytes: 1024 * 1024,
  heartbeatMs: 10_000,
} as const

export type ServerDeps = Omit<ApiDeps, 'allowedOrigins' | 'tickets'> & Partial<Pick<ApiDeps, 'tickets'>>

interface Client {
  readonly site: LiveSite
  readonly session: Session
}

const send = (socket: WebSocket, message: ServerMessage): void => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

const reject = (socket: Duplex, status: number, text: string): void => {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

/** The session token travels as a WebSocket sub-protocol: never in the URL, never in logs. */
export function tokenFromProtocols(header: string | string[] | undefined): string | null {
  const values = (Array.isArray(header) ? header.join(',') : (header ?? '')).split(',').map((v) => v.trim())
  const entry = values.find((v) => v.startsWith(WS_TOKEN_PREFIX))
  return entry ? entry.slice(WS_TOKEN_PREFIX.length) || null : null
}

function handleConnection(socket: WebSocket, client: Client, deps: ServerDeps, alive: WeakSet<WebSocket>): void {
  const bucket = createTokenBucket(SERVER_LIMITS.commandBurst, SERVER_LIMITS.commandsPerS)
  let violations = 0
  alive.add(socket)

  // Without this listener an oversize frame (ws emits 'error' + closes 1009) would crash the process.
  socket.on('error', (error) => {
    logger.warn('Client socket error', { error: error.message })
    socket.terminate()
  })
  socket.on('pong', () => alive.add(socket))
  socket.on('message', (data: RawData) => {
    try {
      if (!bucket.tryRemove()) {
        violations += 1
        if (violations >= SERVER_LIMITS.maxViolations) return socket.close(1008, 'Rate limit exceeded')
        if (violations === 1) send(socket, { type: 'error', message: 'Rate limit exceeded' })
        return
      }
      violations = 0
      if (!deps.sessions.get(client.session.token)) return socket.close(WS_CLOSE.unauthorized, 'Session expired')
      if (client.session.operator.role === 'viewer') {
        return send(socket, { type: 'error', message: 'View-only account: commands are disabled' })
      }
      const parsed = parseCommand(data.toString())
      if (!parsed.ok) return send(socket, { type: 'error', message: parsed.error })
      const error = client.site.engine.dispatch(parsed.command)
      if (error) send(socket, { type: 'error', message: error })
      else
        logger.info('Command', {
          site: client.site.definition.id,
          by: client.session.operator.username,
          type: parsed.command.type,
        })
    } catch (error) {
      logger.error('Command handling failed', { error: error instanceof Error ? error.message : String(error) })
      send(socket, { type: 'error', message: 'Internal error' })
    }
  })

  send(socket, { type: 'welcome', site: client.site.summary(), operator: client.session.operator })
  send(socket, client.site.engine.snapshot())
}

const isLoopback = (host: string): boolean => ['127.0.0.1', '::1', 'localhost'].includes(host)

/**
 * One HTTP server: the sign-in/sites API under /api and authenticated live streams at
 * /ws?site=<id>. Every site's swarm keeps running whether or not anyone is watching.
 */
export function startServer(deps: ServerDeps, options: ServerOptions): Promise<RunningServer> {
  if (!isLoopback(options.host)) {
    logger.warn('Server bound to a non-loopback address: put it behind TLS (wss/https) before exposing it', {
      host: options.host,
    })
  }

  return new Promise((resolve, rejectStart) => {
    const tickets = deps.tickets ?? createTicketStore(STREAM_TICKET_TTL_MS)
    const http = createServer(createApiHandler({ ...deps, tickets, allowedOrigins: options.allowedOrigins }))
    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: SERVER_LIMITS.maxPayloadBytes,
      handleProtocols: (protocols) => (protocols.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
    })
    const clients = new Map<WebSocket, Client>()
    const alive = new WeakSet<WebSocket>()
    let listening = false

    http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://local')
      if (url.pathname !== '/ws') return reject(socket, 404, 'Not Found')
      if (!isAllowedOrigin(req.headers.origin, options.allowedOrigins)) return reject(socket, 401, 'Unauthorized')
      const token = tokenFromProtocols(req.headers['sec-websocket-protocol'])
      const session = token ? deps.sessions.get(token) : null
      if (!session) return reject(socket, 401, 'Unauthorized')
      const site = deps.registry.get(url.searchParams.get('site') ?? '')
      if (!site) return reject(socket, 404, 'Not Found')
      if (clients.size >= SERVER_LIMITS.maxClients) return reject(socket, 503, 'Service Unavailable')
      wss.handleUpgrade(req, socket, head, (ws) => {
        clients.set(ws, { site, session })
        ws.on('close', () => clients.delete(ws))
        handleConnection(ws, { site, session }, deps, alive)
      })
    })

    const dt = 1 / options.tickHz
    const tick = setInterval(() => deps.registry.stepAll(dt), 1000 / options.tickHz)
    const broadcast = setInterval(() => {
      const frames = new Map<string, string>()
      clients.forEach(({ site }, ws) => {
        if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount >= SERVER_LIMITS.maxBufferedBytes) return
        const id = site.definition.id
        const frame = frames.get(id) ?? JSON.stringify(site.engine.snapshot())
        frames.set(id, frame)
        ws.send(frame)
      })
    }, 1000 / options.broadcastHz)
    const heartbeat = setInterval(() => {
      clients.forEach(({ session }, ws) => {
        if (!deps.sessions.get(session.token)) return ws.close(WS_CLOSE.unauthorized, 'Session expired')
        if (!alive.has(ws)) return ws.terminate()
        alive.delete(ws)
        ws.ping()
      })
    }, SERVER_LIMITS.heartbeatMs)

    const stopTimers = (): void => {
      clearInterval(tick)
      clearInterval(broadcast)
      clearInterval(heartbeat)
    }

    http.on('error', (err) => {
      logger.error('Server error', { error: err.message })
      if (!listening) {
        stopTimers()
        rejectStart(err)
      }
    })
    http.listen(options.port, options.host, () => {
      listening = true
      const address = http.address()
      resolve({
        port: typeof address === 'object' && address ? address.port : options.port,
        close: () =>
          new Promise<void>((done) => {
            stopTimers()
            clients.forEach((_, ws) => ws.terminate())
            wss.close()
            http.closeAllConnections()
            http.close(() => done())
          }),
      })
    })
  })
}
