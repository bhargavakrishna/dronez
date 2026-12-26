import { deviceDownlinkSchema, type Command, type DeviceMessage } from '@dronez/contract'
import { WebSocket } from 'ws'
import { logger } from '../logger'

export interface Uplink {
  send(message: DeviceMessage): void
  /** Dropped, not queued, when the link is slow: an old picture is worth nothing. */
  sendFrame(jpeg: Buffer): void
  close(): void
}

const MAX_BUFFERED_BYTES = 512 * 1024
const MAX_RETRY_MS = 15_000
/** Close code when the key was revoked or another connection took over: do not fight for the line. */
const REPLACED_CODE = 4401
/** The server pings every 4 s; silence for this long means the link is dead even if TCP has not noticed. */
const SILENCE_MS = 12_000

/** The drone's side of the link: dials out, reconnects for ever, and answers every command. */
export function connectUplink(url: string, key: string, execute: (c: Command) => string | null): Uplink {
  let socket: WebSocket | undefined
  let attempt = 0
  let closed = false
  /** Server clock minus ours: a drone without GPS time must neither refuse good commands nor run stale ones. */
  let clockOffsetMs = 0
  let retry: ReturnType<typeof setTimeout> | undefined

  const receive = (ws: WebSocket, raw: string): void => {
    const parsed = deviceDownlinkSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return logger.warn('Ignored an unknown server message')
    const m = parsed.data
    if (m.type === 'hello') {
      clockOffsetMs = m.serverTime - Date.now()
      return logger.info('Uplink ready', { drone: m.droneId, site: m.siteId, clockOffsetMs })
    }
    // A command that arrives late may no longer be safe to carry out.
    const error = Date.now() + clockOffsetMs > m.expiresAt ? 'command arrived too late' : execute(m.command)
    logger.info('Command', { type: m.command.type, error })
    ws.send(JSON.stringify({ type: 'ack', id: m.id, error } satisfies DeviceMessage))
  }

  const connect = (): void => {
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${key}` }, handshakeTimeout: 10_000 })
    socket = ws
    let silence: ReturnType<typeof setTimeout> | undefined
    const heard = (): void => {
      clearTimeout(silence)
      silence = setTimeout(() => ws.terminate(), SILENCE_MS)
    }
    ws.on('open', () => {
      attempt = 0
      heard()
    })
    ws.on('ping', heard)
    ws.on('message', (data) => {
      try {
        receive(ws, data.toString())
      } catch (error) {
        logger.warn('Bad server message', { error: error instanceof Error ? error.message : String(error) })
      }
    })
    ws.on('error', (e) => logger.warn('Uplink error', { error: e.message }))
    ws.on('close', (code) => {
      clearTimeout(silence)
      if (closed) return
      const delay = (code === REPLACED_CODE ? MAX_RETRY_MS : Math.min(MAX_RETRY_MS, 500 * 2 ** attempt++)) * (0.7 + Math.random() * 0.6)
      logger.warn('Uplink down, retrying', { code, inMs: Math.round(delay) })
      retry = setTimeout(connect, delay)
    })
  }
  connect()

  const ready = (): WebSocket | null =>
    socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_BUFFERED_BYTES ? socket : null
  return {
    send: (message) => ready()?.send(JSON.stringify(message)),
    sendFrame: (jpeg) => ready()?.send(jpeg),
    close() {
      closed = true
      clearTimeout(retry)
      socket?.close()
    },
  }
}
