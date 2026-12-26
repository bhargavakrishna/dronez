import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  DEVICE_LIMITS, deviceMessageSchema, WS_CLOSE, type Detection, type DeviceDownlink, type DeviceTelemetry,
} from '@dronez/contract'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { hashToken } from '../auth/sessions'
import type { Db } from '../db/db'
import type { FacePipeline } from '../faces/pipeline'
import type { FaceService } from '../faces/service'
import { channels, type Bus } from '../live/bus'
import { createTokenBucket } from '../live/rateLimit'
import type { DroneState, SiteEvent } from '../live/state'
import { refuse } from '../live/upgrade'
import { logger } from '../logger'
import { toDetections, toTelemetry } from './normalise'

const HEARTBEAT_MS = 4000
const PERSIST_MS = 1000
/** Onboard detections older than this are dropped rather than shown as current. */
const DETECTIONS_TTL_MS = 3000
const CAMERA_LIVE_MS = 3000
const MAX_DRONES = 500
/** Consecutive bad messages before the connection is dropped as broken or hostile. */
const MAX_BAD_MESSAGES = 20
/** Telemetry, detections and acknowledgements together, counted before anything is parsed. */
const MAX_TEXT_PER_S = 40
const MAX_TEXT_BYTES = 128 * 1024
export const DEVICE_KEY_PATTERN = /^dz_[A-Za-z0-9_-]{20,64}$/

interface DroneIdentity {
  readonly tenantId: string
  readonly siteId: string
  readonly droneId: string
  readonly epoch: number
  readonly keyHash: string
  readonly faceRecognition: boolean
}

/** The key alone decides which drone this is. Each connection gets a higher epoch: the newest wins. */
async function identify(db: Db, key: string): Promise<DroneIdentity | null> {
  const keyHash = hashToken(key)
  const [r] = await db.system((q) =>
    q<{ tenant_id: string; site_id: string; id: string; epoch: number; face_recognition: boolean }>(
      `UPDATE drones d SET epoch = d.epoch + 1 FROM tenants t, sites s
        WHERE d.key_hash = $1 AND t.id = d.tenant_id AND NOT t.disabled AND s.tenant_id = d.tenant_id AND s.id = d.site_id
        RETURNING d.tenant_id, d.site_id, d.id, d.epoch, s.face_recognition`,
      [keyHash],
    ),
  )
  return r
    ? { tenantId: r.tenant_id, siteId: r.site_id, droneId: r.id, epoch: r.epoch, keyHash, faceRecognition: r.face_recognition }
    : null
}

/** false = the key was revoked or a newer connection took over. */
async function persist(db: Db, d: DroneIdentity, state: DroneState): Promise<boolean> {
  const { lat, lon, alt } = state.telemetry.position
  const rows = await db.tenant(d.tenantId, (q) =>
    q(
      `WITH owned AS (
         UPDATE drones SET last_state = $3::jsonb, last_seen = $4 WHERE id = $1 AND epoch = $2 AND key_hash = $5 RETURNING tenant_id, id, site_id
       ), point AS (
         INSERT INTO track_points (tenant_id, drone_id, site_id, at, lat, lon, alt)
         SELECT tenant_id, id, site_id, $4, $6, $7, $8 FROM owned ON CONFLICT DO NOTHING
       ) SELECT id FROM owned`,
      [d.droneId, d.epoch, JSON.stringify(state), new Date(state.at), d.keyHash, lat, lon, alt],
    ),
  )
  return rows.length === 1
}

/**
 * Rechecked on a timer, whatever the drone is or is not sending: a revoked key, a disabled
 * organisation, a moved drone or a changed face-recognition setting must all end this connection.
 */
async function stillValid(db: Db, d: DroneIdentity): Promise<boolean> {
  const rows = await db.system((q) =>
    q(
      `SELECT FROM drones d JOIN tenants t ON t.id = d.tenant_id JOIN sites s ON s.tenant_id = d.tenant_id AND s.id = d.site_id
        WHERE d.tenant_id = $1 AND d.id = $2 AND d.key_hash = $3 AND d.epoch = $4 AND d.site_id = $5
          AND s.face_recognition = $6 AND NOT t.disabled`,
      [d.tenantId, d.droneId, d.keyHash, d.epoch, d.siteId, d.faceRecognition],
    ),
  )
  return rows.length === 1
}

type Takeover = { readonly type: 'takeover'; readonly epoch: number }

function serveDrone(ws: WebSocket, d: DroneIdentity, db: Db, bus: Bus, faces: FacePipeline | null): () => void {
  const siteChannel = channels.site(d.tenantId, d.siteId)
  const publish = (event: SiteEvent): void => bus.publish(siteChannel, JSON.stringify(event))
  const telemetryBucket = createTokenBucket(DEVICE_LIMITS.maxTelemetryHz * 2, DEVICE_LIMITS.maxTelemetryHz * 2)
  const textBucket = createTokenBucket(MAX_TEXT_PER_S, MAX_TEXT_PER_S)
  const frameBucket = createTokenBucket(15, 15)
  let telemetry: DeviceTelemetry | null = null
  let onboard: { readonly at: number; readonly list: readonly Detection[] } = { at: 0, list: [] }
  let frameAt = 0
  let bad = 0
  let alive = true
  let persistedAt = 0
  let persisting = false

  const fail = (error: unknown): void =>
    logger.warn('Drone record unavailable', { drone: d.droneId, error: error instanceof Error ? error.message : String(error) })

  const dismiss = (): void => ws.close(WS_CLOSE.unauthorized, 'Key revoked, replaced by a newer connection, or settings changed')

  const report = (now: number): void => {
    if (!telemetry) return
    const state: DroneState = {
      droneId: d.droneId,
      epoch: d.epoch,
      at: now,
      telemetry: toTelemetry(d.droneId, telemetry, now - frameAt < CAMERA_LIVE_MS),
      detections: [...(faces?.detections(now) ?? []), ...(now - onboard.at < DETECTIONS_TTL_MS ? onboard.list : [])],
    }
    publish({ kind: 'state', state })
    if (persisting || now - persistedAt < PERSIST_MS) return
    persisting = true
    persistedAt = now
    persist(db, d, state)
      .then((owned) => !owned && dismiss())
      .catch(fail)
      .finally(() => {
        persisting = false
      })
  }

  const onText = (raw: string, now: number): void => {
    let json: unknown = null
    try {
      json = JSON.parse(raw)
    } catch {
      // falls through to the validation failure below
    }
    const parsed = deviceMessageSchema.safeParse(json)
    if (!parsed.success) {
      bad += 1
      if (bad === 1) logger.warn('Invalid drone message', { drone: d.droneId, issue: parsed.error.issues[0]?.path.join('.') })
      if (bad >= MAX_BAD_MESSAGES) ws.close(1008, 'Too many invalid messages')
      return
    }
    bad = 0
    const m = parsed.data
    if (m.type === 'ack') return publish({ kind: 'ack', id: m.id, error: m.error && `${d.droneId}: ${m.error}` })
    if (!telemetryBucket.tryRemove()) return
    if (m.type === 'detections') {
      onboard = { at: now, list: toDetections(d.droneId, m.detections, m.timeS, now / 1000) }
      return
    }
    telemetry = m
    report(now)
  }

  const onFrame = (jpeg: Buffer, now: number): void => {
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || !frameBucket.tryRemove()) return
    frameAt = now
    bus.publish(channels.frames(d.tenantId, d.droneId), jpeg)
    if (telemetry) faces?.offer(jpeg, telemetry)
  }

  ws.on('message', (data: RawData, isBinary) => {
    const bytes = data as Buffer
    if (isBinary) onFrame(bytes, Date.now())
    else if (textBucket.tryRemove() && bytes.length <= MAX_TEXT_BYTES) onText(bytes.toString(), Date.now())
  })
  ws.on('pong', () => {
    alive = true
  })
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate()
    alive = false
    ws.ping()
    stillValid(db, d).then((ok) => !ok && dismiss(), fail)
  }, HEARTBEAT_MS)
  return () => clearInterval(heartbeat)
}

export interface Ingest {
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>
  close(): void
}

/** Drone uplink: WSS /ingest. The drone always dials out, so it works behind mobile-network NAT. */
export function createIngest(db: Db, bus: Bus, faces: FaceService | null): Ingest {
  const wss = new WebSocketServer({ noServer: true, maxPayload: DEVICE_LIMITS.maxFrameBytes })

  async function start(ws: WebSocket, d: DroneIdentity): Promise<void> {
    const stop = serveDrone(ws, d, db, bus, d.faceRecognition ? (faces?.pipelineFor(d) ?? null) : null)
    ws.on('close', (code) => {
      stop()
      logger.info('Drone disconnected', { tenant: d.tenantId, drone: d.droneId, epoch: d.epoch, code })
    })
    ws.on('error', () => ws.terminate())
    const channel = channels.downlink(d.tenantId, d.droneId)
    const unsubscribe = await bus.subscribe(channel, (payload) => {
      const message = JSON.parse(payload.toString()) as DeviceDownlink | Takeover
      if (message.type !== 'takeover') return void (ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(message)))
      if (message.epoch > d.epoch) ws.close(WS_CLOSE.unauthorized, 'Replaced by a newer connection')
    })
    if (ws.readyState !== WebSocket.OPEN) return unsubscribe()
    ws.on('close', unsubscribe)
    bus.publish(channel, JSON.stringify({ type: 'takeover', epoch: d.epoch } satisfies Takeover))
    ws.send(JSON.stringify({ type: 'hello', droneId: d.droneId, siteId: d.siteId, epoch: d.epoch, serverTime: Date.now() } satisfies DeviceDownlink))
    logger.info('Drone connected', { tenant: d.tenantId, site: d.siteId, drone: d.droneId, epoch: d.epoch })
  }

  return {
    async upgrade(req, socket, head) {
      const key = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
      if (!DEVICE_KEY_PATTERN.test(key)) return refuse(socket, 401)
      if (wss.clients.size >= MAX_DRONES) return refuse(socket, 503)
      const drone = await identify(db, key)
      if (!drone) return refuse(socket, 401)
      wss.handleUpgrade(req, socket, head, (ws) => {
        start(ws, drone).catch((error: unknown) => {
          logger.error('Drone session failed', { error: error instanceof Error ? error.message : String(error) })
          ws.terminate()
        })
      })
    },
    close: () => wss.clients.forEach((c) => c.terminate()),
  }
}
