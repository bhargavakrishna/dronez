import { WS_CLOSE, WS_PROTOCOL, WS_TOKEN_PREFIX, type Command, type Sighting, type SnapshotMessage, type WelcomeMessage } from '@dronez/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import { parseServerMessage, reconnectDelayMs } from '../lib/protocol'

export type ConnectionStatus = 'connecting' | 'open' | 'closed'

export interface ServerNotice {
  readonly id: number
  readonly message: string
}

/** No valid snapshot for this long means the picture on screen can no longer be trusted. */
const STALE_AFTER_MS = 2000

export interface SwarmConnection {
  readonly snapshot: SnapshotMessage | null
  readonly welcome: WelcomeMessage | null
  readonly status: ConnectionStatus
  /** True when the last valid snapshot is too old (link down, or frames failing validation). */
  readonly stale: boolean
  readonly notice: ServerNotice | null
  /** Latest pushed sighting: new, or changed by a review. */
  readonly sighting: Sighting | null
  /** Returns false when the link is down and the command was not sent. */
  readonly send: (command: Command) => boolean
}

export interface ConnectionTarget {
  readonly url: string
  readonly token: string
  readonly siteId: string
  /** Session rejected or expired: the console must sign in again. */
  readonly onUnauthorized: () => void
}

/** Live link to one site's swarm with automatic reconnect and contract validation. */
export function useSwarmConnection({ url, token, siteId, onUnauthorized }: ConnectionTarget): SwarmConnection {
  const [snapshot, setSnapshot] = useState<SnapshotMessage | null>(null)
  const [welcome, setWelcome] = useState<WelcomeMessage | null>(null)
  const unauthorizedRef = useRef(onUnauthorized)
  useEffect(() => {
    unauthorizedRef.current = onUnauthorized
  }, [onUnauthorized])
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const [notice, setNotice] = useState<ServerNotice | null>(null)
  const [sighting, setSighting] = useState<Sighting | null>(null)
  const [stale, setStale] = useState(false)
  const socketRef = useRef<WebSocket | null>(null)
  const lastSnapshotAtRef = useRef(0)

  useEffect(() => {
    const timer = setInterval(() => {
      setStale(lastSnapshotAtRef.current > 0 && Date.now() - lastSnapshotAtRef.current > STALE_AFTER_MS)
    }, STALE_AFTER_MS / 4)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let disposed = false
    let attempt = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const connect = (): void => {
      setStatus('connecting')
      // Token rides in the sub-protocol list, never in the URL (which ends up in logs).
      const socket = new WebSocket(`${url}?site=${encodeURIComponent(siteId)}`, [WS_PROTOCOL, `${WS_TOKEN_PREFIX}${token}`])
      socketRef.current = socket
      socket.onopen = () => {
        attempt = 0
        setStatus('open')
      }
      socket.onmessage = (event: MessageEvent<unknown>) => {
        const message = parseServerMessage(event.data)
        if (message?.type === 'snapshot') {
          lastSnapshotAtRef.current = Date.now()
          setSnapshot(message)
        }
        if (message?.type === 'welcome') setWelcome(message)
        if (message?.type === 'sighting') setSighting(message.sighting)
        if (message?.type === 'error') setNotice({ id: Date.now(), message: message.message })
      }
      socket.onclose = (event: CloseEvent) => {
        if (disposed) return
        setStatus('closed')
        // The handshake 401 surfaces as 1006 with no frame; only an explicit 4401 is a definite sign-out.
        if (event.code === WS_CLOSE.unauthorized) return unauthorizedRef.current()
        if (event.code === WS_CLOSE.unknownSite) return
        retryTimer = setTimeout(connect, reconnectDelayMs(attempt))
        attempt += 1
      }
    }

    connect()
    return () => {
      disposed = true
      clearTimeout(retryTimer)
      socketRef.current?.close()
    }
  }, [url, token, siteId])

  const send = useCallback((command: Command): boolean => {
    const socket = socketRef.current
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(command))
    return true
  }, [])

  return { snapshot, welcome, status, stale, notice, sighting, send }
}
