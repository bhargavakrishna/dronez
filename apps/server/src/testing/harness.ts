import { setTimeout as sleep } from 'node:timers/promises'
import { WS_PROTOCOL, WS_TOKEN_PREFIX, type Command, type DeviceMessage, type ServerMessage } from '@dronez/contract'
import sharp from 'sharp'
import { WebSocket } from 'ws'
import { loadConfig, type ServerConfig } from '../config'
import { openEmbedded, type Db } from '../db/db'
import type { FaceEngine } from '../faces/engine'
import { EMBEDDING_DIM } from '../faces/models'
import { createMemoryBus, type Bus } from '../live/bus'
import { DEMO_DEVICE_KEY, seedDemo } from '../provision/demo'
import { startServer, type RunningServer } from '../server'

export const ORIGIN = 'http://localhost:5180'
export const PASSWORD = 'dronez-demo-66b459'

/** Full-size pictures contain one face; its identity is the picture's colour. Crops contain none. */
export const fakeEngine: FaceEngine = {
  async detect(image) {
    if (image.width !== 640 || image.data[1]! > 200) return []
    const landmarks = [[290, 210], [350, 210], [320, 240], [295, 270], [345, 270]].map(([x, y]) => ({ x: x!, y: y! }))
    return [{ x: 260, y: 160, w: 120, h: 140, score: 0.95, landmarks }]
  },
  async embed(image) {
    const axis = image.data[0]! > image.data[2]! ? 0 : 1
    return Array.from({ length: EMBEDDING_DIM }, (_, i) => (i === axis ? 1 : 0))
  },
}

export const picture = (background: string): Promise<Buffer> =>
  sharp({ create: { width: 640, height: 480, channels: 3, background } }).jpeg().toBuffer()

export const until = async <T>(read: () => T | Promise<T>, what: string, ms = 6000): Promise<NonNullable<T>> => {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await sleep(20)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

export const TELEMETRY: Extract<DeviceMessage, { type: 'telemetry' }> = {
  type: 'telemetry', position: { lat: 17.4478, lon: 78.3766, alt: 30 }, speedMps: 4, headingDeg: -90, battery: 80,
  gpsErrorM: 1, role: 'active', gimbal: { pitchDeg: 45, yawOffsetDeg: 0 }, intent: [], hfovDeg: 84,
}

export async function connectDrone(port: number, key = DEMO_DEVICE_KEY, onCommand: (c: Command) => string | null = () => null) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ingest`, { headers: { Authorization: `Bearer ${key}` } })
  const commands: Command[] = []
  let closeCode: number | null = null
  ws.on('close', (code) => {
    closeCode = code
  })
  const hello = new Promise<void>((resolve, reject) => {
    ws.on('error', reject)
    ws.on('message', (data) => {
      const m = JSON.parse(data.toString())
      if (m.type === 'hello') return resolve()
      commands.push(m.command)
      ws.send(JSON.stringify({ type: 'ack', id: m.id, error: onCommand(m.command) }))
    })
  })
  await hello
  return {
    ws, commands,
    closeCode: () => closeCode,
    report: (over: object = {}) => ws.send(JSON.stringify({ ...TELEMETRY, ...over })),
    send: (data: object | Buffer) => ws.send(Buffer.isBuffer(data) ? data : JSON.stringify(data)),
  }
}

export async function openConsole(port: number, token: string, site: string, origin = ORIGIN) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?site=${site}`, [WS_PROTOCOL, `${WS_TOKEN_PREFIX}${token}`], { origin })
  const messages: ServerMessage[] = []
  let closeCode: number | null = null
  ws.on('message', (d) => messages.push(JSON.parse(d.toString())))
  ws.on('close', (code) => {
    closeCode = code
  })
  await new Promise<void>((resolve, reject) => {
    ws.on('open', resolve)
    ws.on('error', reject)
  })
  const last = <K extends ServerMessage['type']>(type: K) =>
    messages.filter((m): m is Extract<ServerMessage, { type: K }> => m.type === type).at(-1)
  return { ws, messages, last, closeCode: () => closeCode, command: (c: object) => ws.send(JSON.stringify(c)) }
}

export interface Harness {
  readonly db: Db
  readonly server: RunningServer
  api(path: string, options?: { token?: string; body?: unknown; method?: string; origin?: string }): Promise<{ status: number; body: any; headers: Headers; bytes: Buffer }>
  login(tenant: string, username: string): Promise<string>
  close(): Promise<void>
}

export async function startHarness(over: Partial<ServerConfig> = {}, shared?: { db: Db; bus: Bus }, engine: FaceEngine | null = fakeEngine): Promise<Harness> {
  const base = loadConfig({ SERVER_PORT: '0' })
  const config: ServerConfig = { ...base, faces: { ...base.faces, sampleMs: 10 }, ...over }
  const db = shared?.db ?? (await openEmbedded())
  if (!shared) await seedDemo(db)
  const server = await startServer(config, db, shared?.bus ?? createMemoryBus(), engine)
  const api: Harness['api'] = async (path, { token, body, method, origin } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(origin ? { Origin: origin } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const bytes = Buffer.from(await res.arrayBuffer())
    const json = res.headers.get('content-type')?.includes('json')
    return { status: res.status, headers: res.headers, bytes, body: json ? JSON.parse(bytes.toString()) : null }
  }
  return {
    db, server, api,
    async login(tenant, username) {
      const res = await api('/api/login', { body: { tenant, username, password: PASSWORD } })
      if (res.status !== 200) throw new Error(`Login failed: ${res.status} ${JSON.stringify(res.body)}`)
      return res.body.token
    },
    async close() {
      await server.close()
      if (!shared) await db.close()
    },
  }
}
