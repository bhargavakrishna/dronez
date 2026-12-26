import { snapshotMessageSchema } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { createRng } from '../math/rng'
import { distance, vec3 } from '../math/vector'
import { applyCommand } from './commands'
import { updateVitals, VITALS, type SimDrone } from './drone'
import { createEngine } from './engine'
import { computeLinks, connectedIds } from './links'
import { toSnapshot } from './snapshot'
import { BATTERY_FAILSAFE_PCT, createSwarm, slotTargets, stepSwarm, type SimConfig, type SwarmState } from './swarm'

const config: SimConfig = {
  origin: { lat: 12.9716, lon: 77.5946, alt: 0 },
  activeCount: 6,
  reserveCount: 2,
  cruiseAltM: 40,
  commRangeM: 150,
  intentHorizonS: 6,
  geofenceRadiusM: 5000,
}

const run = (state: SwarmState, seconds: number, dt = 0.1): SwarmState => {
  const rng = createRng(3)
  return Array.from({ length: Math.round(seconds / dt) }).reduce<SwarmState>((s) => stepSwarm(s, dt, rng), state)
}

const byId = (state: SwarmState, id: string): SimDrone => {
  const drone = state.drones.find((d) => d.id === id)
  if (!drone) throw new Error(`missing ${id}`)
  return drone
}

describe('createSwarm', () => {
  it('creates active and reserve drones parked at base', () => {
    const state = createSwarm(config, createRng(1))
    expect(state.drones.filter((d) => d.role === 'active')).toHaveLength(6)
    expect(state.drones.filter((d) => d.role === 'reserve')).toHaveLength(2)
    expect(state.drones.every((d) => d.position.z === 0)).toBe(true)
  })
})

describe('stepSwarm', () => {
  it('flies active drones into their formation slots', () => {
    const initial = createSwarm(config, createRng(1))
    const settled = run(initial, 90)
    const slots = slotTargets(settled)
    settled.drones
      .filter((d) => d.role === 'active')
      .forEach((d) => expect(distance(d.position, slots[d.slot ?? 0] ?? vec3())).toBeLessThan(3))
  })

  it('keeps reserves parked and never mutates the previous state', () => {
    const initial = createSwarm(config, createRng(1))
    const snapshotBefore = JSON.stringify(initial)
    const next = stepSwarm(initial, 1, createRng(2))
    expect(JSON.stringify(initial)).toBe(snapshotBefore)
    expect(byId(next, 'UAV-07').position).toEqual(byId(initial, 'UAV-07').position)
  })

  it('sends a nearly flat drone home automatically and closes the formation gap', () => {
    const initial = createSwarm(config, createRng(1))
    const drained = {
      ...initial,
      drones: initial.drones.map((d) => (d.id === 'UAV-02' ? { ...d, battery: BATTERY_FAILSAFE_PCT - 1 } : d)),
    }
    const next = stepSwarm(drained, 0.1, createRng(2))
    expect(byId(next, 'UAV-02').role).toBe('returning')
    expect(
      next.drones
        .filter((d) => d.role === 'active')
        .map((d) => d.slot)
        .sort(),
    ).toEqual([0, 1, 2, 3, 4])
  })

  it('advances simulation time', () => {
    expect(stepSwarm(createSwarm(config, createRng(1)), 0.5, createRng(1)).timeS).toBe(0.5)
  })
})

describe('updateVitals', () => {
  const drone: SimDrone = {
    id: 'UAV-01',
    role: 'active',
    slot: 0,
    position: vec3(0, 0, 40),
    velocity: vec3(5, 0, 0),
    home: vec3(),
    battery: 50,
    gpsErrorM: 8,
    motorHealth: 1,
  }

  it('drains battery and recovers GPS in flight', () => {
    const next = updateVitals(drone, 10, () => 0.99)
    expect(next.battery).toBeLessThan(50)
    expect(next.gpsErrorM).toBeLessThan(8)
  })

  it('injects faults when the dice say so', () => {
    const next = updateVitals(drone, 1, () => 0)
    expect(next.gpsErrorM).toBeGreaterThanOrEqual(6)
    expect(next.motorHealth).toBeLessThan(1)
  })

  it('charges and services reserves', () => {
    const next = updateVitals({ ...drone, role: 'reserve', motorHealth: 0.5 }, 10, () => 0)
    expect(next.battery).toBeGreaterThan(50)
    expect(next.motorHealth).toBeGreaterThan(0.5)
    expect(next.gpsErrorM).toBe(VITALS.gpsNominalM)
  })
})

describe('set_gimbal', () => {
  const config: SimConfig = {
    origin: { lat: 12.97, lon: 77.59, alt: 0 },
    activeCount: 3,
    reserveCount: 1,
    cruiseAltM: 30,
    commRangeM: 200,
    intentHorizonS: 5,
    geofenceRadiusM: 1000,
    gimbal: { pitchDeg: 40, yawOffsetDeg: 0 },
  }
  const state = createSwarm(config, createRng(1))
  const oblique = { pitchDeg: 25, yawOffsetDeg: -90 }

  it('starts every camera at the mission tilt and reports it in telemetry', () => {
    expect(Object.values(state.gimbals)).toEqual(Array(4).fill({ pitchDeg: 40, yawOffsetDeg: 0 }))
    expect(toSnapshot(state, config).drones[0]!.gimbal).toEqual({ pitchDeg: 40, yawOffsetDeg: 0 })
  })

  it('points one camera, or all of them, and rejects unknown drones', () => {
    const one = applyCommand(state, { type: 'set_gimbal', droneId: 'UAV-02', gimbal: oblique }, config)
    expect(one.state.gimbals['UAV-02']).toEqual(oblique)
    expect(one.state.gimbals['UAV-01']).toEqual({ pitchDeg: 40, yawOffsetDeg: 0 })
    const all = applyCommand(state, { type: 'set_gimbal', gimbal: oblique }, config)
    expect(new Set(Object.values(all.state.gimbals).map((g) => JSON.stringify(g)))).toEqual(
      new Set([JSON.stringify(oblique)]),
    )
    expect(applyCommand(state, { type: 'set_gimbal', droneId: 'UAV-77', gimbal: oblique }, config).error).toMatch(
      /Unknown/,
    )
    expect(state.gimbals['UAV-02']).toEqual({ pitchDeg: 40, yawOffsetDeg: 0 }) // not mutated
  })
})

describe('applyCommand', () => {
  const state = createSwarm(config, createRng(1))

  it('changes formation and constraints', () => {
    expect(applyCommand(state, { type: 'set_formation', formation: 'ring' }, config).state.formation).toBe('ring')
    const constraints = { minSeparationM: 12, maxSpeedMps: 4, avoidance: 0.2 }
    expect(applyCommand(state, { type: 'set_constraints', constraints }, config).state.constraints).toEqual(constraints)
  })

  it('moves the target and turns the formation to face the move', () => {
    const east = { lat: config.origin.lat + 0.0011, lon: config.origin.lon + 0.01, alt: 60 }
    const { state: moved } = applyCommand(state, { type: 'move_to', position: east }, config)
    expect(moved.target.z).toBeCloseTo(60)
    expect(moved.headingRad).toBeGreaterThan(0)
  })

  it('keeps the heading for tiny moves', () => {
    const here = { ...config.origin, lat: config.origin.lat + 120 / 6_378_137 / (Math.PI / 180), alt: 50 }
    expect(applyCommand(state, { type: 'move_to', position: here }, config).state.headingRad).toBe(0)
  })

  it('swaps a unit with the most charged reserve, handing over its slot', () => {
    const { state: next, error } = applyCommand(state, { type: 'swap_with_reserve', droneId: 'UAV-03' }, config)
    expect(error).toBeNull()
    expect(byId(next, 'UAV-03').role).toBe('returning')
    const incoming = next.drones.find((d) => d.role === 'active' && d.slot === byId(state, 'UAV-03').slot)
    expect(incoming?.id).toMatch(/UAV-0[78]/)
  })

  it('refuses a swap when no reserve is charged', () => {
    const drained = { ...state, drones: state.drones.map((d) => (d.role === 'reserve' ? { ...d, battery: 10 } : d)) }
    const result = applyCommand(drained, { type: 'swap_with_reserve', droneId: 'UAV-01' }, config)
    expect(result.error).toBe('No charged reserve available')
    expect(result.state).toBe(drained)
  })

  it('rejects commands for drones that are not active', () => {
    expect(applyCommand(state, { type: 'return_to_base', droneId: 'UAV-07' }, config).error).toMatch(/not an active/)
    expect(applyCommand(state, { type: 'swap_with_reserve', droneId: 'UAV-99' }, config).error).toMatch(/not an active/)
  })

  it('returns a unit to base and closes the gap in slot numbering', () => {
    const { state: next } = applyCommand(state, { type: 'return_to_base', droneId: 'UAV-02' }, config)
    const slots = next.drones.filter((d) => d.role === 'active').map((d) => d.slot)
    expect(slots.sort()).toEqual([0, 1, 2, 3, 4])
  })

  it('rejects targets outside the geofence', () => {
    const far = { lat: config.origin.lat + 0.1, lon: config.origin.lon, alt: 50 }
    const result = applyCommand(state, { type: 'move_to', position: far }, config)
    expect(result.error).toMatch(/outside the 5.0 km operating area/)
    expect(result.state).toBe(state)
  })

  it('lands several returning drones on adjacent pads without deadlocking', () => {
    const airborne = run(createSwarm(config, createRng(1)), 40)
    const recalled = ['UAV-01', 'UAV-02', 'UAV-03'].reduce<SwarmState>(
      (s, droneId) => applyCommand(s, { type: 'return_to_base', droneId }, config).state,
      airborne,
    )
    const landed = run(recalled, 150)
    ;['UAV-01', 'UAV-02', 'UAV-03'].forEach((id) => expect(byId(landed, id).role).toBe('reserve'))
  })

  it('lands returning drones and turns them into reserves', () => {
    const airborne = run(createSwarm(config, createRng(1)), 40)
    const { state: recalled } = applyCommand(airborne, { type: 'return_to_base', droneId: 'UAV-01' }, config)
    const landed = run(recalled, 120)
    expect(byId(landed, 'UAV-01').role).toBe('reserve')
    expect(byId(landed, 'UAV-01').position).toEqual(byId(landed, 'UAV-01').home)
  })
})

describe('links', () => {
  it('links only nodes within range with quality falling off with distance', () => {
    const links = computeLinks(
      [
        { id: 'UAV-01', position: vec3(0, 0, 0) },
        { id: 'UAV-02', position: vec3(50, 0, 0) },
        { id: 'UAV-03', position: vec3(500, 0, 0) },
      ],
      100,
    )
    expect(links).toEqual([{ a: 'UAV-01', b: 'UAV-02', quality: 0.5 }])
    expect(connectedIds(links).has('UAV-03')).toBe(false)
  })

  it('caps links per node so a dense swarm stays O(n)', () => {
    const dense = Array.from({ length: 40 }, (_, i) => ({
      id: `UAV-${i + 1}`,
      position: vec3(i % 7, Math.floor(i / 7), 0),
    }))
    const links = computeLinks(dense, 1000, 4)
    expect(links.length).toBeLessThanOrEqual(40 * 4)
    expect(connectedIds(links).size).toBe(40)
  })
})

describe('snapshot + engine', () => {
  it('produces a snapshot that satisfies the wire contract', () => {
    const snapshot = toSnapshot(run(createSwarm(config, createRng(1)), 20), config)
    expect(() => snapshotMessageSchema.parse(snapshot)).not.toThrow()
    expect(snapshot.drones.find((d) => d.role === 'active')?.intent).toHaveLength(6)
    expect(snapshot.drones.find((d) => d.role === 'reserve')?.intent).toEqual([])
  })

  it('engine steps and dispatches commands', () => {
    const engine = createEngine(config, 9)
    engine.step(1)
    expect(engine.state().timeS).toBe(1)
    expect(engine.dispatch({ type: 'set_formation', formation: 'grid' })).toBeNull()
    expect(engine.snapshot().formation).toBe('grid')
    expect(engine.dispatch({ type: 'return_to_base', droneId: 'UAV-08' })).not.toBeNull()
  })
})
