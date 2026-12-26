import { WS_CLOSE, WS_PROTOCOL, WS_TOKEN_PREFIX, type ServerMessage } from '@dronez/contract'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createOperatorDirectory } from '../auth/operators'
import { hashPassword } from '../auth/password'
import { createSessionStore, type SessionStore } from '../auth/sessions'
import { loadConfig } from '../config'
import { createSiteRegistry } from '../sites/registry'
import { DEFAULT_SITES } from '../sites/sites'
import { isAllowedOrigin, parseCommand } from './protocol'
import { createTokenBucket } from './rateLimit'
import { startServer, tokenFromProtocols, type RunningServer } from './server'

const ORIGIN = 'http://localhost:5180'
const PASSWORD = 'correct horse battery'
const SITE = DEFAULT_SITES[1]!.id

describe('parseCommand', () => {
  it('accepts valid commands', () => {
    expect(parseCommand('{"type":"set_formation","formation":"grid"}')).toEqual({
      ok: true,
      command: { type: 'set_formation', formation: 'grid' },
    })
  })

  it('rejects malformed JSON and invalid shapes with generic errors', () => {
    expect(parseCommand('{oops')).toEqual({ ok: false, error: 'Malformed JSON' })
    expect(parseCommand('{"type":"set_formation","formation":"<img>"}')).toEqual({
      ok: false,
      error: 'Invalid command',
    })
  })
})

describe('isAllowedOrigin / tokenFromProtocols', () => {
  it('requires an exact allow-list match', () => {
    expect(isAllowedOrigin(ORIGIN, [ORIGIN])).toBe(true)
    expect(isAllowedOrigin('http://evil.example', [ORIGIN])).toBe(false)
    expect(isAllowedOrigin(undefined, [ORIGIN])).toBe(false)
  })

  it('extracts the bearer token from the sub-protocol header', () => {
    expect(tokenFromProtocols(`${WS_PROTOCOL}, ${WS_TOKEN_PREFIX}abc`)).toBe('abc')
    expect(tokenFromProtocols([WS_PROTOCOL, `${WS_TOKEN_PREFIX}xyz`])).toBe('xyz')
    expect(tokenFromProtocols(WS_PROTOCOL)).toBeNull()
    expect(tokenFromProtocols(undefined)).toBeNull()
    expect(tokenFromProtocols(WS_TOKEN_PREFIX)).toBeNull()
  })
})

describe('createTokenBucket', () => {
  it('allows a burst then refills over time', () => {
    let now = 0
    const bucket = createTokenBucket(2, 1, () => now)
    expect([bucket.tryRemove(), bucket.tryRemove(), bucket.tryRemove()]).toEqual([true, true, false])
    now = 1000
    expect(bucket.tryRemove()).toBe(true)
  })
})

describe('loadConfig', () => {
  it('applies defaults, with demo operators and five sites in development', () => {
    const config = loadConfig({})
    expect(config.server.host).toBe('127.0.0.1')
    expect(config.server.allowedOrigins).toContain(ORIGIN)
    expect(config.operators.length).toBeGreaterThan(0)
    expect(config.sites.map((s) => s.mission.kind)).toEqual([
      'perimeter-patrol',
      'warehouse-security',
      'solar-inspection',
      'search-rescue',
      'parking-patrol',
    ])
  })

  it('fails fast on invalid values and refuses demo accounts in production', () => {
    expect(() => loadConfig({ SIM_PORT: 'abc' })).toThrow(/SIM_PORT/)
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SIM_OPERATORS_FILE is required/)
  })

  it('applies global anomaly overrides to every site', () => {
    const c = loadConfig({
      SIM_ANOMALY_CATALOG: new URL('../../anomalies.example.json', import.meta.url).pathname,
      SIM_ANOMALY_SPAWN_PER_MIN: '9',
    })
    expect(c.sites.every((s) => s.mission.ground[0]?.label === 'crop disease patch')).toBe(true)
    expect(c.siteTemplate.perception?.spawnPerMin).toBe(9)
  })
})

describe('startServer', () => {
  let server: RunningServer | null = null
  let sessions: SessionStore
  afterEach(async () => {
    await server?.close()
    server = null
  })

  const boot = async (): Promise<RunningServer> => {
    sessions = createSessionStore(60_000)
    const hash = hashPassword(PASSWORD)
    server = await startServer(
      {
        registry: createSiteRegistry(DEFAULT_SITES, { commRangeM: 250, intentHorizonS: 6 }, 1),
        sessions,
        operators: createOperatorDirectory([
          { username: 'op', displayName: 'Op', role: 'operator', passwordHash: hash },
          { username: 'watch', displayName: 'Watcher', role: 'viewer', passwordHash: hash },
        ]),
      },
      { host: '127.0.0.1', port: 0, allowedOrigins: [ORIGIN], tickHz: 20, broadcastHz: 10 },
    )
    return server
  }

  const api = (port: number, path: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      ...init,
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...init.headers },
    })

  const login = async (port: number, username = 'op'): Promise<string> => {
    const res = await api(port, '/api/login', {
      method: 'POST',
      body: JSON.stringify({ username, password: PASSWORD }),
    })
    return ((await res.json()) as { token: string }).token
  }

  const connect = (port: number, token: string, site = SITE, origin = ORIGIN) =>
    new WebSocket(`ws://127.0.0.1:${port}/ws?site=${site}`, [WS_PROTOCOL, `${WS_TOKEN_PREFIX}${token}`], { origin })

  const nextMessage = (ws: WebSocket, type: ServerMessage['type']): Promise<ServerMessage> =>
    new Promise((resolve) => {
      const listener = (data: Buffer): void => {
        const message = JSON.parse(data.toString()) as ServerMessage
        if (message.type !== type) return
        ws.off('message', listener)
        resolve(message)
      }
      ws.on('message', listener)
    })

  const rejectedWith = (ws: WebSocket): Promise<number> =>
    new Promise((resolve) => ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)))

  it('signs in, lists sites with their missions, and signs out', async () => {
    const { port } = await boot()
    const bad = await api(port, '/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'op', password: 'nope' }),
    })
    expect(bad.status).toBe(401)
    expect(await bad.json()).toEqual({ error: 'Invalid username or password' })

    const token = await login(port)
    const auth = { Authorization: `Bearer ${token}` }
    const me = (await (await api(port, '/api/session', { headers: auth })).json()) as { operator: unknown }
    expect(me.operator).toEqual({ username: 'op', displayName: 'Op', role: 'operator' })
    const { sites } = (await (await api(port, '/api/sites', { headers: auth })).json()) as {
      sites: { mission: { kind: string } }[]
    }
    expect(sites.map((s) => s.mission.kind)).toContain('warehouse-security')

    await api(port, '/api/logout', { method: 'POST', headers: auth })
    expect((await api(port, '/api/sites', { headers: auth })).status).toBe(401)
  })

  it('protects the API: no token, foreign origin, malformed body, unknown route', async () => {
    const { port } = await boot()
    expect((await api(port, '/api/sites')).status).toBe(401)
    expect((await api(port, '/api/sites', { headers: { Origin: 'http://evil.example' } })).status).toBe(403)
    expect((await api(port, '/api/login', { method: 'POST', body: '{' })).status).toBe(400)
    expect((await api(port, '/api/login', { method: 'POST', body: '{}' })).status).toBe(400)
    expect((await api(port, '/api/login', { method: 'POST', body: 'x'.repeat(10_000) })).status).toBe(413)
    expect((await api(port, '/nope')).status).toBe(404)
    expect((await api(port, '/api/sites', { method: 'OPTIONS' })).status).toBe(204)
  })

  it('streams MJPEG camera video only with a valid single-use ticket', async () => {
    const { port } = await boot()
    const token = await login(port)
    const auth = { Authorization: `Bearer ${token}` }
    const bad = await api(port, '/api/video/ticket', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ siteId: SITE, droneId: 'UAV-99' }),
    })
    expect(bad.status).toBe(404)
    expect((await api(port, '/api/video/ticket', { method: 'POST', headers: auth, body: '{}' })).status).toBe(400)
    expect((await api(port, '/api/video/ticket', { method: 'POST', headers: auth, body: '{' })).status).toBe(400)

    const res = await api(port, '/api/video/ticket', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ siteId: SITE, droneId: 'UAV-01' }),
    })
    const { url } = (await res.json()) as { url: string }
    const ac = new AbortController()
    const stream = await fetch(`http://127.0.0.1:${port}${url}&mode=thermal`, { signal: ac.signal })
    expect(stream.headers.get('content-type')).toContain('multipart/x-mixed-replace')
    const reader = stream.body!.getReader()
    const { value } = await reader.read()
    const head = Buffer.from(value!).subarray(0, 60).toString('latin1')
    expect(head).toContain('Content-Type: image/jpeg')
    ac.abort()
    expect((await fetch(`http://127.0.0.1:${port}${url}`)).status).toBe(401) // ticket already used
  })

  it('lets one operator flip between cameras: the oldest stream is retired, not refused', async () => {
    const { port } = await boot()
    const auth = { Authorization: `Bearer ${await login(port)}` }
    const open = async (droneId: string) => {
      const res = await api(port, '/api/video/ticket', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ siteId: SITE, droneId }),
      })
      const { url } = (await res.json()) as { url: string }
      return fetch(`http://127.0.0.1:${port}${url}`)
    }
    const statuses = []
    for (const id of ['UAV-01', 'UAV-02', 'UAV-03', 'UAV-04']) statuses.push((await open(id)).status)
    expect(statuses).toEqual([200, 200, 200, 200])
  })

  it('rate-limits password guessing', async () => {
    const { port } = await boot()
    const attempt = () =>
      api(port, '/api/login', { method: 'POST', body: JSON.stringify({ username: 'op', password: 'x' }) })
    const statuses = []
    for (let i = 0; i < 7; i += 1) statuses.push((await attempt()).status)
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true)
    expect(statuses[6]).toBe(429)
  })

  it('streams welcome then snapshots for the chosen site and reports command errors', async () => {
    const { port } = await boot()
    const ws = connect(port, await login(port))
    const welcome = await nextMessage(ws, 'welcome')
    expect(welcome.type === 'welcome' && welcome.site.id).toBe(SITE)
    const first = await nextMessage(ws, 'snapshot')
    expect(first.type === 'snapshot' && first.formation).toBe('grid')

    ws.send('not json')
    expect(await nextMessage(ws, 'error')).toEqual({ type: 'error', message: 'Malformed JSON' })
    ws.close()
  })

  it('refuses commands from view-only accounts', async () => {
    const { port } = await boot()
    const ws = connect(port, await login(port, 'watch'))
    await nextMessage(ws, 'snapshot')
    ws.send(JSON.stringify({ type: 'set_formation', formation: 'ring' }))
    expect(await nextMessage(ws, 'error')).toEqual({
      type: 'error',
      message: 'View-only account: commands are disabled',
    })
    ws.close()
  })

  it('rejects streams without a valid session, from foreign origins, or for unknown sites', async () => {
    const { port } = await boot()
    expect(await rejectedWith(connect(port, 'forged-token'))).toBe(401)
    const token = await login(port)
    expect(await rejectedWith(connect(port, token, SITE, 'http://evil.example'))).toBe(401)
    expect(await rejectedWith(connect(port, token, 'atlantis'))).toBe(404)
    expect(await rejectedWith(new WebSocket(`ws://127.0.0.1:${port}/other`, { origin: ORIGIN }))).toBe(404)
  })

  it('drops a live stream once its session is revoked', async () => {
    const { port } = await boot()
    const token = await login(port)
    const ws = connect(port, token)
    await nextMessage(ws, 'snapshot')
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)))
    sessions.revoke(token)
    ws.send(JSON.stringify({ type: 'set_formation', formation: 'ring' }))
    expect(await closed).toBe(WS_CLOSE.unauthorized)
  })

  it('survives an oversize frame and keeps serving other clients', async () => {
    const { port } = await boot()
    const token = await login(port)
    const attacker = connect(port, token)
    await nextMessage(attacker, 'snapshot')
    const closed = new Promise<number>((resolve) => attacker.on('close', (code) => resolve(code)))
    attacker.on('error', () => undefined)
    attacker.send('x'.repeat(10_000))
    expect(await closed).toBe(1009)

    const operator = connect(port, token)
    expect((await nextMessage(operator, 'snapshot')).type).toBe('snapshot')
    operator.close()
  })

  it('rate-limits command floods', async () => {
    const { port } = await boot()
    const ws = connect(port, await login(port))
    await nextMessage(ws, 'snapshot')
    const limited = new Promise<boolean>((resolve) => {
      ws.on('message', (data: Buffer) => {
        const message = JSON.parse(data.toString()) as ServerMessage
        if (message.type === 'error' && message.message === 'Rate limit exceeded') resolve(true)
      })
    })
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)))
    Array.from({ length: 40 }).forEach(() => ws.send(JSON.stringify({ type: 'set_formation', formation: 'grid' })))
    expect(await limited).toBe(true)
    expect(await closed).toBe(1008)
  })
})
