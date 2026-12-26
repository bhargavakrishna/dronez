import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyTenant, newDeviceKey, setDroneKey } from './provision/provision'
import { connectDrone, ORIGIN, PASSWORD, picture, startHarness, until, type Harness } from './testing/harness'

let h: Harness
let operator: string
let admin: string
let acme: string
beforeAll(async () => {
  h = await startHarness()
  operator = await h.login('demo', 'operator')
  admin = await h.login('demo', 'admin')
  acme = await h.login('acme', 'operator')
})
afterAll(() => h.close())

const siteIds = async (token: string) => (await h.api('/api/sites', { token })).body.sites.map((s: { id: string }) => s.id)

describe('sign-in', () => {
  it('needs the right organisation, and says the same thing for every wrong part', async () => {
    const attempt = (tenant: string | undefined, username: string, password: string) =>
      h.api('/api/login', { body: { tenant, username, password } })
    expect((await attempt(undefined, 'operator', PASSWORD)).status).toBe(400)
    const wrong = [await attempt('demo', 'operator', 'nope'), await attempt('demo', 'nobody', PASSWORD), await attempt('acme', 'admin', PASSWORD)]
    expect(wrong.map((r) => [r.status, r.body.error])).toEqual(Array(3).fill([401, 'Invalid organisation, username or password']))
  })

  it('stops guessing at one account without blocking the others', async () => {
    const guess = async () => (await h.api('/api/login', { body: { tenant: 'acme', username: 'target', password: 'x' } })).status
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) statuses.push(await guess())
    expect(statuses).toEqual([...Array(10).fill(401), 429])
    expect(await h.login('demo', 'operator')).toBeTruthy()
  })

  it('ends a session on sign-out', async () => {
    const token = await h.login('demo', 'viewer')
    expect((await h.api('/api/session', { token })).body.operator.role).toBe('viewer')
    await h.api('/api/logout', { token, method: 'POST' })
    expect((await h.api('/api/session', { token })).status).toBe(401)
  })

  it('locks out a disabled user at once', async () => {
    const token = await h.login('demo', 'viewer')
    await h.db.system((q) => q(`UPDATE users SET disabled = true WHERE tenant_id = 'demo' AND username = 'viewer'`))
    expect((await h.api('/api/session', { token })).status).toBe(401)
  })

  it('rejects foreign origins, unknown paths and junk bodies', async () => {
    expect((await h.api('/api/sites', { token: operator, origin: 'https://evil.example' })).status).toBe(403)
    const ok = await h.api('/api/sites', { token: operator, origin: ORIGIN })
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect((await h.api('/api/sites', { method: 'OPTIONS', origin: ORIGIN })).status).toBe(204)
    expect((await h.api('/api/nope')).status).toBe(404)
    expect((await h.api('/api/login', { body: { tenant: 'demo', username: 'x'.repeat(20_000), password: 'x' } })).status).toBe(413)
    expect((await h.api('/healthz')).body).toEqual({ ok: true })
  })
})

describe('who sees which site', () => {
  it('separates tenants, and command centres within a tenant', async () => {
    expect(await siteIds(admin)).toEqual(['hosur-wh7', 'blr-perimeter'])
    expect(await siteIds(operator)).toEqual(['hosur-wh7', 'blr-perimeter'])
    expect(await siteIds(await h.login('demo', 'hosur'))).toEqual(['hosur-wh7'])
    expect(await siteIds(acme)).toEqual(['acme-yard'])
  })
})

describe('locations, history and video', () => {
  it('serves them to users of the site only', async () => {
    const drone = await connectDrone(h.server.port)
    const jpeg = await picture('#00ff00')
    const feed = setInterval(() => {
      drone.report()
      drone.send(jpeg)
    }, 50)
    try {
      const hosur = await h.login('demo', 'hosur')
      const found = await until(async () => (await h.api('/api/locations', { token: operator })).body.drones[0], 'a location')
      expect(found).toMatchObject({ siteId: 'blr-perimeter', droneId: 'UAV-01', online: true, headingDeg: 270, position: { alt: 30 } })
      for (const token of [hosur, acme]) expect((await h.api('/api/locations', { token })).body.drones).toEqual([])

      const track = '/api/sites/blr-perimeter/drones/UAV-01/track'
      expect((await h.api(track, { token: operator })).body.points[0]).toMatchObject({ lat: 17.4478, lon: 78.3766 })
      for (const token of [hosur, acme]) expect((await h.api(track, { token })).status).toBe(404)
      expect((await h.api(`${track}?minutes=0`, { token: operator })).status).toBe(400)

      const body = { siteId: 'blr-perimeter', droneId: 'UAV-01' }
      for (const token of [hosur, acme]) expect((await h.api('/api/video/ticket', { token, body })).status).toBe(404)
      const { url } = (await h.api('/api/video/ticket', { token: operator, body })).body
      const abort = new AbortController()
      const stream = await fetch(`http://127.0.0.1:${h.server.port}${url}`, { signal: abort.signal })
      expect(stream.headers.get('content-type')).toContain('multipart/x-mixed-replace')
      let received = Buffer.alloc(0)
      for await (const chunk of stream.body!) {
        received = Buffer.concat([received, chunk])
        if (received.includes(jpeg)) break
      }
      expect(received.includes(jpeg)).toBe(true)
      abort.abort()
      expect((await h.api(url)).status).toBe(401) // tickets work once
    } finally {
      clearInterval(feed)
      drone.ws.close()
    }
  })
})

describe('administration', () => {
  it('keeps the audit log for admins and records sign-ins', async () => {
    expect((await h.api('/api/audit', { token: operator })).status).toBe(403)
    const { entries } = (await h.api('/api/audit', { token: admin })).body
    expect(entries.some((e: { action: string }) => e.action === 'sign_in')).toBe(true)
  })

  it('validates tenant files, and refuses references to another tenant', async () => {
    await expect(applyTenant(h.db, { id: 'Bad Id', name: 'x', sites: [], users: [] })).rejects.toThrow()
    const foreign = { id: 'acme', name: 'Acme', sites: [], users: [], commandCenters: [{ id: 'hq', name: 'HQ', sites: ['blr-perimeter'] }] }
    await expect(applyTenant(h.db, foreign)).rejects.toThrow(/foreign key/)
    await expect(setDroneKey(h.db, 'acme', 'UAV-01', newDeviceKey())).rejects.toThrow(/No drone/)
  })
})
