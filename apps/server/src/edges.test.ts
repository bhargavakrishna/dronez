import type { IncomingMessage } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { verifyPassword } from './auth/password'
import { createFacePipeline, type PipelineDeps } from './faces/pipeline'
import { loadConfig } from './config'
import { createMemoryBus } from './live/bus'
import { clientIp } from './live/upgrade'
import { fakeEngine, picture, startHarness, TELEMETRY } from './testing/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => void (await Promise.all(cleanups.splice(0).map((c) => c()))))

describe('caller address', () => {
  const req = (forwarded?: string) =>
    ({ headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }, socket: { remoteAddress: '10.0.0.1' } }) as unknown as IncomingMessage
  it('believes only what our own proxies added', () => {
    expect(clientIp(req('6.6.6.6'), 0)).toBe('10.0.0.1')
    expect(clientIp(req('6.6.6.6, 5.5.5.5'), 1)).toBe('5.5.5.5')
    expect(clientIp(req('6.6.6.6, 5.5.5.5, 4.4.4.4'), 2)).toBe('5.5.5.5')
    expect(clientIp(req('5.5.5.5'), 2)).toBe('5.5.5.5')
    expect(clientIp(req(), 1)).toBe('10.0.0.1')
  })
})

describe('settings and passwords', () => {
  it('reports bad settings by name and needs both database addresses', () => {
    expect(() => loadConfig({ SERVER_PORT: 'x' })).toThrow(/SERVER_PORT/)
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x' })).toThrow(/together/)
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/required/)
    const full = loadConfig({ DATABASE_URL: 'postgres://a', DATABASE_ADMIN_URL: 'postgres://b', SERVER_HOST: '0.0.0.0', OPENROUTER_API_KEY: 'k' })
    expect(full.database).toEqual({ appUrl: 'postgres://a', adminUrl: 'postgres://b' })
    expect(full.openRouter?.apiKey).toBe('k')
  })
  it('never accepts a damaged password record', async () => {
    expect(await verifyPassword('x', 'scrypt:16384:8:1:AAAA:AAAA')).toBe(false)
    const hash32 = Buffer.alloc(32).toString('base64')
    expect(await verifyPassword('x', `scrypt:3:8:1:AAAA:${hash32}`)).toBe(false)
  })
})

describe('the bus', () => {
  it('keeps going when one listener fails', async () => {
    const bus = createMemoryBus()
    const good = vi.fn()
    await bus.subscribe('c', () => {
      throw new Error('broken listener')
    })
    await bus.subscribe('c', good)
    bus.publish('c', 'x')
    expect(good).toHaveBeenCalledOnce()
    await bus.close()
  })
})

describe('video streams', () => {
  it('retire the oldest when one person opens too many', async () => {
    const h = await startHarness()
    cleanups.push(() => h.close())
    const token = await h.login('demo', 'operator')
    const open = async () => {
      const { url } = (await h.api('/api/video/ticket', { token, body: { siteId: 'blr-perimeter', droneId: 'UAV-01' } })).body
      const reader = (await fetch(`http://127.0.0.1:${h.server.port}${url}`)).body!.getReader()
      await reader.read()
      let ended = false
      void reader.read().then((r) => (ended = r.done), () => (ended = true))
      return { ended: () => ended, cancel: () => reader.cancel().catch(() => undefined) }
    }
    const streams = []
    for (let i = 0; i < 9; i++) streams.push(await open())
    await sleep(100)
    expect(streams.map((s) => s.ended())).toEqual([true, ...Array(8).fill(false)])
    await Promise.all(streams.map((s) => s.cancel()))
  })
  it('reject bad requests; the clip list is empty here', async () => {
    const h = await startHarness()
    cleanups.push(() => h.close())
    const token = await h.login('demo', 'operator')
    expect((await h.api('/api/media', { token })).body).toEqual({ clips: [] })
    expect((await h.api('/api/video/ticket', { token, body: { siteId: '../x', droneId: 'UAV-01' } })).status).toBe(400)
    expect((await h.api('/api/video/stream')).status).toBe(401)
  })
})

describe('the face pipeline', () => {
  const sighting = { id: 's', subjectId: 'WL-1', status: 'pending' } as Awaited<ReturnType<PipelineDeps['record']>>
  const telemetry = { ...TELEMETRY, headingDeg: 0 }
  const make = (over: Partial<PipelineDeps>) =>
    createFacePipeline({
      engine: fakeEngine, settings: { threshold: 0.45, minFacePx: 32, sampleMs: 0 }, droneId: 'UAV-01', epoch: 1,
      search: async () => ({ subjectId: 'WL-1', list: 'Trespass notice', similarity: 0.8 }), record: async () => sighting, ...over,
    })
  const feed = async (p: ReturnType<typeof make>, jpeg: Buffer, times = 1) => {
    for (let i = 0; i < times; i++) {
      p.offer(jpeg, telemetry)
      await p.idle()
      await sleep(2)
    }
  }

  it('stops drawing a box as soon as the face is gone from the picture', async () => {
    const p = make({})
    await feed(p, await picture('#ff0000'), 3)
    expect(p.detections()[0]).toMatchObject({ severity: 'critical', observers: [{ bbox: expect.any(Object) }] })
    await feed(p, await picture('#00ff00'))
    expect(p.detections()[0]?.observers[0]?.bbox).toBeUndefined()
    expect(p.detections(Date.now() + 60_000)).toEqual([])
  })
  it('claims no match when it could not be stored, and survives broken pictures', async () => {
    const p = make({ record: async () => Promise.reject(new Error('subject was deleted')) })
    await feed(p, await picture('#ff0000'), 3)
    expect(p.detections()[0]).toMatchObject({ severity: 'info' })
    await feed(p, Buffer.from([0xff, 0xd8, 0, 0]))
    expect(p.detections()).toHaveLength(1)
  })
})

describe('organisations without face recognition models', () => {
  it('get a clear answer instead of an error', async () => {
    const h = await startHarness({}, undefined, null)
    cleanups.push(() => h.close())
    const token = await h.login('demo', 'admin')
    const body = { id: 'WL-1', watchlistId: 'trespass', legalBasis: 'x', expiresInDays: 1, photo: 'AAAA' }
    expect((await h.api('/api/subjects', { token, body })).status).toBe(503)
  })
})
