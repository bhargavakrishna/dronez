import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Sighting } from '@dronez/contract'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { hashToken } from './auth/sessions'
import { loadConfig } from './config'
import { openEmbedded } from './db/db'
import { decodeImage } from './faces/engine'
import { recordSighting } from './faces/store'
import { GATEWAY_LIMITS } from './live/gateway'
import { createMemoryBus } from './live/bus'
import { DEMO_DEVICE_KEY, DEMO_TENANTS, seedDemo } from './provision/demo'
import { applyTenant, assertNoDemoSecrets, setDroneKey } from './provision/provision'
import { connectDrone, openConsole, picture, startHarness, until, type Harness } from './testing/harness'

let h: Harness
let admin: string
const cleanups: (() => void)[] = []
beforeAll(async () => {
  h = await startHarness()
  admin = await h.login('demo', 'admin')
})
afterAll(() => h.close())
afterEach(() => cleanups.splice(0).forEach((c) => c()))

/** Sends raw bytes, because a normal client refuses to build these requests. */
const rawUpgrade = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = connect(h.server.port, '127.0.0.1', () =>
      socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`),
    )
    socket.once('data', (d) => {
      resolve(d.toString().split('\r\n')[0]!)
      socket.destroy()
    })
    socket.once('error', reject)
  })

describe('hostile connections', () => {
  it('cannot crash the server with a malformed address', async () => {
    expect(await rawUpgrade('//')).toContain('400')
    expect((await h.api('/healthz')).status).toBe(200)
  })

  it('are slowed down before they reach the database, without touching other callers behind a proxy', async () => {
    const own = await startHarness({ proxyHops: 1 })
    try {
      const attempt = (ip: string) =>
        fetch(`http://127.0.0.1:${own.server.port}/healthz`, { headers: { 'X-Forwarded-For': ip } }).then((r) => r.headers.get('x-ratelimit-remaining'))
      // The left part is whatever the client claims; only the part our proxy added counts.
      const first = Number(await attempt('1.1.1.1, 9.9.9.9'))
      expect(Number(await attempt('2.2.2.2, 9.9.9.9'))).toBe(first - 1)
      expect(Number(await attempt('9.9.9.8'))).toBe(first)
    } finally {
      await own.close()
    }
    const results = await Promise.allSettled(Array.from({ length: 80 }, () => connectDrone(h.server.port, 'dz_unknown_key_000000000000')))
    const messages = results.map((r) => (r.status === 'rejected' ? String(r.reason) : 'accepted'))
    expect(messages.some((m) => m.includes('429'))).toBe(true)
    expect(messages).not.toContain('accepted')
  })
})

describe('a stolen or withdrawn drone key', () => {
  it('stops working even when the holder only sends video', async () => {
    await sleep(2500) // let the per-address allowance used up above refill
    const drone = await connectDrone(h.server.port)
    const jpeg = await picture('#00ff00')
    drone.report()
    const timer = setInterval(() => drone.send(jpeg), 100)
    cleanups.push(() => clearInterval(timer), () => drone.ws.terminate())
    await sleep(300)
    await setDroneKey(h.db, 'demo', 'UAV-01', null)
    expect(await until(() => drone.closeCode(), 'the drone to be cut off', 9000)).toBe(4401)
    await setDroneKey(h.db, 'demo', 'UAV-01', DEMO_DEVICE_KEY)
  }, 15_000)
})

describe('limits per person', () => {
  it('caps the consoles one user can open', async () => {
    const token = await h.login('demo', 'viewer')
    for (let i = 0; i < GATEWAY_LIMITS.maxPerUser; i++) {
      const c = await openConsole(h.server.port, token, 'blr-perimeter')
      cleanups.push(() => c.ws.terminate())
    }
    await expect(openConsole(h.server.port, token, 'blr-perimeter')).rejects.toThrow('429')
    const other = await openConsole(h.server.port, admin, 'blr-perimeter')
    other.ws.terminate()
  })
})

describe('who may administer', () => {
  it('keeps organisation-wide tools from an admin tied to one command centre', async () => {
    await h.db.system((q) =>
      q(`INSERT INTO users SELECT tenant_id, 'centre-admin', 'Centre Admin', 'admin', password_hash, 'hosur', false FROM users WHERE tenant_id = 'demo' AND username = 'admin'`),
    )
    const token = await h.login('demo', 'centre-admin')
    for (const path of ['/api/audit', '/api/subjects', '/api/watchlists']) expect((await h.api(path, { token })).status).toBe(403)
    expect((await h.api('/api/subjects/WL-1', { token, method: 'DELETE' })).status).toBe(403)
    const demo = DEMO_TENANTS[0]!
    const file = { ...demo, users: [{ ...demo.users[0]!, commandCenter: 'hosur' }] }
    await expect(applyTenant(h.db, file)).rejects.toThrow(/admin/i)
  })
})

describe('demo secrets', () => {
  it('cannot reach a real installation', () => {
    expect(() => assertNoDemoSecrets(DEMO_TENANTS[0]!)).toThrow(/demo password/i)
    expect(() => loadConfig({ SERVER_HOST: '0.0.0.0' })).toThrow(/DATABASE_URL/)
    expect(loadConfig({ SERVER_HOST: '127.0.0.1' }).database).toBeNull()
  })
})

describe('pictures', () => {
  it('are only decoded when they really are JPEG, PNG or WebP', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')
    await expect(decodeImage(svg)).rejects.toThrow(/format/i)
    const gif = await sharp({ create: { width: 9, height: 9, channels: 3, background: 'red' } }).gif().toBuffer()
    await expect(decodeImage(gif)).rejects.toThrow(/format/i)
    expect((await decodeImage(await picture('red'))).width).toBe(640)
  })
})

describe('a match after a decision', () => {
  const at = (msAgo: number) => Date.now() - msAgo
  it('asks again when a person who was ruled out comes back later', async () => {
    const db = await openEmbedded()
    cleanups.push(() => void db.close())
    await seedDemo(db)
    await db.system(async (q) => {
      await q(`INSERT INTO subjects VALUES ('demo', 'WL-9', 'trespass', 'test', 'admin', now(), now() + interval '1 day')`)
    })
    const see = (msAgo: number): Promise<{ sighting: Sighting; created: boolean }> =>
      recordSighting(db, { tenantId: 'demo', siteId: 'blr-perimeter', droneId: 'UAV-01' }, {
        hit: { subjectId: 'WL-9', list: 'Trespass notice', similarity: 0.6 }, samples: 3, firstAt: at(msAgo), lastAt: at(msAgo),
        position: null, original: Buffer.from('a'), enhanced: Buffer.from('b'),
      })
    const first = await see(120_000)
    await db.system((q) => q(`UPDATE sightings SET status = 'rejected'`))
    const later = await see(60_000)
    expect(later).toMatchObject({ created: true, sighting: { status: 'pending' } })
    expect(later.sighting.id).not.toBe(first.sighting.id)
    // Still standing in front of the camera: the same appearance, already judged.
    await db.system((q) => q(`UPDATE sightings SET status = 'rejected', last_seen = now() - interval '10 seconds' WHERE id = $1`, [later.sighting.id]))
    expect((await see(0)).created).toBe(false)
  })

  it('leaves a trail of who looked at the pictures', async () => {
    const [row] = await h.db.system(async (q) => {
      await q(`INSERT INTO subjects VALUES ('demo', 'WL-8', 'trespass', 'test', 'admin', now(), now() + interval '1 day')`)
      return q<{ id: string }>(
        `INSERT INTO sightings (tenant_id, site_id, drone_id, subject_id, list, similarity, samples, first_seen, last_seen, original, enhanced)
         VALUES ('demo', 'blr-perimeter', 'UAV-01', 'WL-8', 'x', 0.6, 3, now(), now(), 'a', 'b') RETURNING id`,
      )
    })
    expect((await h.api(`/api/sightings/${row!.id}/image/original`, { token: admin })).status).toBe(200)
    const { entries } = (await h.api('/api/audit', { token: admin })).body
    expect(entries[0]).toMatchObject({ actor: 'admin', action: 'sighting_viewed', detail: { id: row!.id, picture: 'original' } })
  })
})

describe('what operators set', () => {
  it('is shared by every node and survives the last viewer leaving', async () => {
    const shared = { db: await openEmbedded(), bus: createMemoryBus() }
    await seedDemo(shared.db)
    const [a, b] = await Promise.all([startHarness({}, shared), startHarness({}, shared)])
    const drone = await connectDrone(a.server.port)
    const timer = setInterval(() => drone.report(), 50)
    try {
      const token = await a.login('demo', 'operator')
      const [one, two] = [await openConsole(a.server.port, token, 'blr-perimeter'), await openConsole(b.server.port, token, 'blr-perimeter')]
      await until(() => one.last('snapshot')?.drones[0]?.link?.online, 'the drone')
      const constraints = { minSeparationM: 12, maxSpeedMps: 5, avoidance: 0.9 }
      one.command({ type: 'set_constraints', constraints })
      await until(() => two.last('snapshot')?.constraints.maxSpeedMps === 5, 'the other node to agree')
      one.ws.close()
      two.ws.close()
      await sleep(100)
      const back = await openConsole(b.server.port, token, 'blr-perimeter')
      await until(() => back.last('snapshot'), 'a snapshot')
      expect(back.last('snapshot')?.constraints).toEqual(constraints)
      back.ws.close()
    } finally {
      clearInterval(timer)
      drone.ws.terminate()
      await Promise.all([a.close(), b.close()])
      await shared.db.close()
    }
  })
})

it('stores tokens only as hashes', async () => {
  const rows = await h.db.system((q) => q('SELECT FROM sessions WHERE token_hash = $1', [hashToken(admin)]))
  expect(rows).toHaveLength(1)
})
