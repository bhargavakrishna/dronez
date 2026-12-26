import { snapshotMessageSchema } from '@dronez/contract'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { newDeviceKey, setDroneKey } from './provision/provision'
import { DEMO_DEVICE_KEY } from './provision/demo'
import { createMemoryBus } from './live/bus'
import { openEmbedded } from './db/db'
import { seedDemo } from './provision/demo'
import { connectDrone, openConsole, startHarness, until, type Harness } from './testing/harness'

let h: Harness
let operator: string
const cleanups: (() => void)[] = []
beforeAll(async () => {
  h = await startHarness()
  operator = await h.login('demo', 'operator')
})
afterAll(() => h.close())
afterEach(async () => {
  cleanups.splice(0).forEach((c) => c())
  await h.db.system((q) => q('DELETE FROM control_leases'))
})

type Drone = Awaited<ReturnType<typeof connectDrone>>
const flying = async (over: object = {}, onCommand?: Parameters<typeof connectDrone>[2]): Promise<Drone> => {
  const drone = await connectDrone(h.server.port, DEMO_DEVICE_KEY, onCommand)
  const timer = setInterval(() => drone.report(over), 50)
  cleanups.push(() => clearInterval(timer), () => drone.ws.terminate())
  return drone
}
const watching = async (token = operator, site = 'blr-perimeter') => {
  const c = await openConsole(h.server.port, token, site)
  cleanups.push(() => c.ws.terminate())
  return c
}
const online = (c: Awaited<ReturnType<typeof watching>>) =>
  until(() => c.last('snapshot')?.drones.find((d) => d.link?.online), 'an online drone')

describe('live location', () => {
  it('reaches every command centre watching, as a contract-valid snapshot', async () => {
    await flying()
    const consoles = await Promise.all([watching(), watching(await h.login('demo', 'admin'))])
    for (const c of consoles) {
      expect(await online(c)).toMatchObject({ id: 'UAV-01', position: { lat: 17.4478, lon: 78.3766 }, unreported: ['motorHealth'] })
      expect(snapshotMessageSchema.safeParse(c.last('snapshot')).success).toBe(true)
      expect(c.last('welcome')?.site.id).toBe('blr-perimeter')
    }
  })

  it('says so when the drone goes silent, instead of showing it as live', async () => {
    const drone = await flying()
    const c = await watching()
    await online(c)
    cleanups.splice(0, 1)[0]!() // stop reporting; the socket stays open, like a hung autopilot
    const alert = await until(() => c.last('snapshot')?.alerts.find((a) => a.kind === 'link_loss'), 'a link alert')
    expect(alert.severity).toBe('critical')
    expect(c.last('snapshot')?.drones[0]?.link?.online).toBe(false)
    expect(drone.ws.readyState).toBe(1)
  })

  it('turns away bad origins, bad tokens, other tenants and other centres', async () => {
    const attempt = (token: string, site = 'blr-perimeter', origin?: string) => openConsole(h.server.port, token, site, origin)
    await expect(attempt(operator, 'blr-perimeter', 'https://evil.example')).rejects.toThrow('403')
    await expect(attempt('x'.repeat(43))).rejects.toThrow('401')
    await expect(attempt(await h.login('acme', 'operator'))).rejects.toThrow('404')
    await expect(attempt(await h.login('demo', 'hosur'))).rejects.toThrow('404')
  })

  it('closes an open console soon after its session ends', async () => {
    const token = await h.login('demo', 'admin')
    const c = await watching(token)
    await h.api('/api/logout', { token, method: 'POST' })
    expect(await until(() => c.closeCode(), 'the console to be closed', 8000)).toBe(4401)
  })
})

describe('what a drone may say', () => {
  it('cannot claim a watchlist match, speak for another drone or break the console with bad data', async () => {
    const drone = await flying()
    const c = await watching()
    await online(c)
    drone.send({ type: 'telemetry', position: { lat: 999, lon: 0, alt: 0 } })
    drone.ws.send('not json')
    drone.send({
      type: 'detections', timeS: 100,
      detections: [{
        id: 'trk-1', label: 'person', sensor: 'eo', severity: 'warning', confidence: 0.9, observers: [{ droneId: 'UAV-77', confidence: 0.9 }],
        corroboration: 'swarm', confirmedBy: ['UAV-77', 'UAV-78'], status: 'tracking', firstSeenS: 90, lastSeenS: 100,
        face: { status: 'match', subjectId: 'WL-1', similarity: 0.99, droneId: 'UAV-77', seenS: 100 },
      }],
    })
    const d = await until(() => c.last('snapshot')?.detections[0], 'the detection')
    expect(d).toMatchObject({ id: 'UAV-01:trk-1', confirmedBy: ['UAV-01'], corroboration: 'single', observers: [{ droneId: 'UAV-01' }] })
    expect(d.face).toBeUndefined()
    expect(Date.now() / 1000 - d.firstSeenS).toBeGreaterThan(9)
  })

  it('is dropped after a run of invalid messages', async () => {
    const drone = await connectDrone(h.server.port)
    Array.from({ length: 20 }).forEach(() => drone.ws.send('junk'))
    expect(await until(() => drone.closeCode(), 'the drone to be dropped')).toBe(1008)
  })

  it('needs a valid key; a newer connection replaces an older one; a new key ends the old one', async () => {
    await expect(connectDrone(h.server.port, 'dz_unknown_key_000000000000')).rejects.toThrow('401')
    await expect(connectDrone(h.server.port, 'short')).rejects.toThrow('401')
    const first = await flying()
    const second = await flying()
    expect(await until(() => first.closeCode(), 'the older connection to close')).toBe(4401)
    expect(second.closeCode()).toBeNull()
    await setDroneKey(h.db, 'demo', 'UAV-01', newDeviceKey())
    expect(await until(() => second.closeCode(), 'the revoked drone to be cut off')).toBe(4401)
    await setDroneKey(h.db, 'demo', 'UAV-01', DEMO_DEVICE_KEY)
  })
})

const near = { type: 'move_to', position: { lat: 17.4483, lon: 78.3771, alt: 30 } }

describe('commands', () => {
  const problem = (c: Awaited<ReturnType<typeof watching>>, text: RegExp) =>
    until(() => c.messages.some((m) => m.type === 'error' && text.test(m.message)), `an error like ${text}`)

  it('reach the drone, and show its refusal to the operator', async () => {
    const drone = await flying({}, (cmd) => (cmd.type === 'set_gimbal' ? 'gimbal is jammed' : null))
    const c = await watching()
    await online(c)
    c.command(near)
    await until(() => drone.commands.some((x) => x.type === 'move_to'), 'the command')
    await until(() => c.last('snapshot')?.target.lat === 17.4483, 'the new target')
    c.command({ type: 'set_gimbal', droneId: 'UAV-01', gimbal: { pitchDeg: 30, yawOffsetDeg: 0 } })
    await problem(c, /UAV-01: gimbal is jammed/)
  })

  it('are refused when unsafe, impossible or not allowed', async () => {
    const c = await watching()
    await until(() => c.last('snapshot')?.drones[0]?.link?.online === false, 'the previous drone to time out')
    c.command(near)
    await problem(c, /No drone is online/)
    const drone = await flying()
    await online(c)
    c.command({ ...near, position: { ...near.position, lat: 13.5 } })
    await problem(c, /outside the 2\.0 km/)
    c.command({ type: 'set_formation', formation: 'grid' })
    await problem(c, /need a swarm/)
    c.command({ type: 'return_to_base', droneId: 'UAV-55' })
    await problem(c, /UAV-55 is offline/)
    c.command({ type: 'self_destruct' })
    await problem(c, /Invalid command/)
    const v = await watching(await h.login('demo', 'viewer'))
    v.command(near)
    await problem(v, /View-only/)
    expect(drone.commands).toEqual([])
  })

  it('let one operator at a time steer, but anyone bring the drone home', async () => {
    const drone = await flying()
    const [first, second] = [await watching(), await watching(await h.login('demo', 'admin'))]
    await online(second)
    first.command(near)
    await until(() => drone.commands.length === 1, 'the first command')
    second.command(near)
    await problem(second, /Demo Operator \(Hyderabad centre\) is in control/)
    second.command({ type: 'return_to_base', droneId: 'UAV-01' })
    await until(() => drone.commands.at(-1)?.type === 'return_to_base', 'return to base')
  })
})

describe('several server nodes', () => {
  it('carry location and commands between a drone on one node and an operator on another', async () => {
    const shared = { db: await openEmbedded(), bus: createMemoryBus() }
    await seedDemo(shared.db)
    const [a, b] = await Promise.all([startHarness({}, shared), startHarness({}, shared)])
    const drone = await connectDrone(a.server.port)
    const timer = setInterval(() => drone.report(), 50)
    const c = await openConsole(b.server.port, await a.login('demo', 'operator'), 'blr-perimeter')
    try {
      await online(c)
      c.command(near)
      await until(() => drone.commands.length === 1, 'the command to cross nodes')
    } finally {
      clearInterval(timer)
      c.ws.terminate()
      drone.ws.terminate()
      await Promise.all([a.close(), b.close()])
      await shared.db.close()
    }
  })
})
