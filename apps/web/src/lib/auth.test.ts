import type { DroneTelemetry, Site } from '@dronez/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from './api'
import { FOLLOW_DWELL_MS, parseCustomStream, pickCamera, resolveSource } from './cameraSource'
import { filterSites, missionStyle, missionsOf } from './missions'
import { canCommand, clearSession, loadSession, saveSession } from './session'

const operator = { username: 'op', displayName: 'Op', role: 'operator' as const }
const token = 't'.repeat(43)

const memoryStorage = () => {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

describe('session storage', () => {
  it('round-trips a live session and drops expired or corrupt ones', () => {
    const s = memoryStorage()
    saveSession(s, { token, operator, expiresAt: 2000, siteId: 'hosur-wh7' })
    expect(loadSession(s, 1000)?.siteId).toBe('hosur-wh7')
    expect(loadSession(s, 3000)).toBeNull()
    s.setItem('dronez.session', '{bad')
    expect(loadSession(s, 0)).toBeNull()
    saveSession(s, { token, operator, expiresAt: 2000, siteId: null })
    clearSession(s)
    expect(loadSession(s, 0)).toBeNull()
  })

  it('knows who may command', () => {
    expect(canCommand(operator)).toBe(true)
    expect(canCommand({ ...operator, role: 'viewer' })).toBe(false)
  })
})

describe('api client', () => {
  afterEach(() => vi.unstubAllGlobals())

  const respond = (status: number, body: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    )

  it('signs in and validates the response', async () => {
    respond(200, { token, operator, expiresAt: 5 })
    await expect(api('').login('demo', 'op', 'pw')).resolves.toEqual({ token, operator, expiresAt: 5 })
  })

  it('surfaces the server error message and status', async () => {
    respond(401, { error: 'Invalid username or password' })
    await expect(api('').login('demo', 'op', 'x')).rejects.toMatchObject({
      message: 'Invalid username or password',
      status: 401,
    })
  })

  it('handles unreachable servers, odd errors and malformed payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('down'))),
    )
    await expect(api('').sites(token)).rejects.toMatchObject({ status: 0 })
    respond(500, 'nope')
    await expect(api('').sites(token)).rejects.toMatchObject({ message: 'Request failed (500)' })
    respond(200, { sites: 'nope' })
    await expect(api('').session(token)).rejects.toBeInstanceOf(ApiError)
  })

  it('requests a video ticket for one drone', async () => {
    respond(200, { ticket: 'x'.repeat(32), expiresAt: 9, url: '/api/video/stream?ticket=abc' })
    await expect(api('').videoTicket(token, 'hosur-wh7', 'UAV-01')).resolves.toMatchObject({
      url: '/api/video/stream?ticket=abc',
    })
  })

  it('lists footage clips and gets a reusable media ticket', async () => {
    const clip = {
      id: 'rally-cars',
      title: 'Rally',
      credit: 'Video: x',
      license: 'CC BY 3.0',
      sourceUrl: 'https://e.org',
    }
    respond(200, { clips: [clip] })
    await expect(api('').mediaClips(token)).resolves.toEqual([clip])
    respond(200, { expiresAt: 9, url: '/api/media/stream?ticket=abc' })
    await expect(api('').mediaTicket(token, 'rally-cars')).resolves.toMatchObject({
      url: '/api/media/stream?ticket=abc',
    })
    respond(200, { expiresAt: 9, url: 'https://evil.example/x' })
    await expect(api('').mediaTicket(token, 'rally-cars')).rejects.toBeInstanceOf(ApiError)
  })

  it('lists sites with the bearer token and logs out quietly', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sites: [] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('http://h').sites(token)).resolves.toEqual([])
    expect(fetchMock.mock.calls[0]).toMatchObject([
      'http://h/api/sites',
      { headers: { Authorization: `Bearer ${token}` } },
    ])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('x'))),
    )
    await expect(api('').logout(token)).resolves.toBeUndefined()
  })
})

const site = (id: string, kind: string, label: string, name = id): Site => ({
  id,
  name,
  description: `${name} desc`,
  mission: { kind, label },
  location: { lat: 0, lon: 0 },
  activeDrones: 1,
  reserveDrones: 0,
  liveDetections: 0,
  healthScore: 100,
})

describe('missions', () => {
  const sites = [
    site('a1', 'warehouse-security', 'Warehouse security', 'Hosur'),
    site('b1', 'perimeter-patrol', 'Perimeter patrol', 'Tech park'),
    site('c1', 'warehouse-security', 'Warehouse security', 'Chennai'),
  ]

  it('filters by mission and text', () => {
    expect(filterSites(sites, 'warehouse-security', '').map((s) => s.id)).toEqual(['a1', 'c1'])
    expect(filterSites(sites, 'all', 'chen').map((s) => s.id)).toEqual(['c1'])
    expect(filterSites(sites, 'all', 'perimeter').map((s) => s.id)).toEqual(['b1'])
  })

  it('lists distinct missions and styles unknown kinds generically', () => {
    expect(missionsOf(sites).map((m) => m.kind)).toEqual(['warehouse-security', 'perimeter-patrol'])
    expect(missionStyle('warehouse-security').icon).toBe('▦')
    expect(missionStyle('mars-rover').icon).toBe('◎')
  })
})

describe('camera source', () => {
  const drone = { id: 'UAV-01' } as DroneTelemetry
  const withStream = { ...drone, stream: { kind: 'whep' as const, url: 'http://gw/uav-01/whep' } }

  it('prefers the operator choice, then the drone stream, then synthetic', () => {
    expect(resolveSource(drone, undefined)).toEqual({ kind: 'server' })
    expect(resolveSource(withStream, { kind: 'preview' })).toEqual({ kind: 'synthetic' })
    expect(resolveSource(withStream, { kind: 'auto' })).toMatchObject({ kind: 'stream', origin: 'drone' })
    expect(resolveSource(withStream, { kind: 'local' })).toEqual({ kind: 'local' })
    const clip = {
      id: 'rally-cars',
      title: 'Rally',
      credit: 'Video: x',
      license: 'CC BY 3.0',
      sourceUrl: 'https://e.org',
    }
    expect(resolveSource(withStream, { kind: 'footage', clip })).toEqual({ kind: 'footage', clip })
    const custom = { kind: 'mjpeg' as const, url: 'http://cam/1' }
    expect(resolveSource(drone, { kind: 'custom', stream: custom })).toEqual({
      kind: 'stream',
      stream: custom,
      origin: 'custom',
    })
  })

  it('validates operator-typed URLs like the server does', () => {
    expect(parseCustomStream('whep', '  http://gw/x/whep ')).toEqual({ kind: 'whep', url: 'http://gw/x/whep' })
    expect(typeof parseCustomStream('whep', 'javascript:alert(1)')).toBe('string')
    expect(typeof parseCustomStream('rtsp', 'http://x')).toBe('string')
  })
})

describe('pickCamera', () => {
  const ids = ['UAV-03', 'UAV-06', 'UAV-01']

  it('keeps the current drone while the ranking reshuffles', () => {
    const first = pickCamera(ids, null, false, null, 0)
    expect(first?.droneId).toBe('UAV-03')
    expect(pickCamera(['UAV-06', 'UAV-03', 'UAV-01'], null, false, first, 100)).toBe(first)
  })

  it('obeys an explicit selection and falls back when the drone leaves', () => {
    const sel = pickCamera(ids, 'UAV-01', false, null, 0)
    expect(sel?.droneId).toBe('UAV-01')
    expect(pickCamera(['UAV-06'], null, false, sel, 10)?.droneId).toBe('UAV-06')
    expect(pickCamera([], null, false, sel, 10)).toBeNull()
  })

  it('auto-follow switches to the most critical feed only after the dwell time', () => {
    const p = pickCamera(ids, null, true, null, 0)!
    const reranked = ['UAV-06', 'UAV-03', 'UAV-01']
    expect(pickCamera(reranked, null, true, p, FOLLOW_DWELL_MS - 1)).toBe(p)
    expect(pickCamera(reranked, null, true, p, FOLLOW_DWELL_MS)?.droneId).toBe('UAV-06')
  })
})
