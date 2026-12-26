import type { Formation, GeoPosition, Gimbal, SwarmConstraints } from '@dronez/contract'
import { add, distance, rotateToHeading, scale, vec3, ZERO, type Vec3 } from '../math/vector'
import { randomBetween, type Rng } from '../math/rng'
import { updateVitals, VITALS, type SimDrone } from './drone'
import { formationOffsets, slotSpacing } from './formations'
import { steer } from './steering'

export interface SimConfig {
  readonly origin: GeoPosition
  readonly activeCount: number
  readonly reserveCount: number
  readonly cruiseAltM: number
  readonly commRangeM: number
  readonly intentHorizonS: number
  /** Operating area radius around the base; move_to targets outside it are rejected. */
  readonly geofenceRadiusM: number
  /** Optional live feed per drone; `{id}` in the template is replaced by the drone id. */
  readonly stream?: { readonly kind: 'video' | 'mjpeg' | 'whep'; readonly urlTemplate: string }
  /** Formation the swarm takes off in; defaults to V. */
  readonly initialFormation?: Formation
  /** Where cameras point at take-off; defaults to straight down. */
  readonly gimbal?: Gimbal
}

export interface SwarmState {
  readonly timeS: number
  readonly formation: Formation
  readonly constraints: SwarmConstraints
  /** Formation centre in ENU metres. */
  readonly target: Vec3
  /** Formation facing, radians clockwise from north. */
  readonly headingRad: number
  readonly drones: readonly SimDrone[]
  /** Camera pointing per drone id. */
  readonly gimbals: Readonly<Record<string, Gimbal>>
}

export const NADIR_GIMBAL: Gimbal = { pitchDeg: 90, yawOffsetDeg: 0 }

export const gimbalOf = (state: SwarmState, id: string): Gimbal => state.gimbals[id] ?? NADIR_GIMBAL

/** Heading the drone (and so its camera mount) faces: direction of travel, or the formation's facing when hovering. */
export const droneHeadingRad = (d: SimDrone, state: SwarmState): number =>
  Math.hypot(d.velocity.x, d.velocity.y) < 0.3 ? state.headingRad : Math.atan2(d.velocity.x, d.velocity.y)

export const DEFAULT_CONSTRAINTS: SwarmConstraints = { minSeparationM: 8, maxSpeedMps: 8, avoidance: 0.6 }

const PARKING_COLUMNS = 8
const PARKING_SPACING_M = 5
const LANDED_TOLERANCE_M = 1.5
/** Inside this horizontal radius of its pad a returning drone stops yielding to neighbours, or adjacent pads deadlock. */
const FINAL_APPROACH_M = 12
/** Active drones below this charge abandon the formation and return automatically. */
export const BATTERY_FAILSAFE_PCT = 5

export const droneIdFor = (index: number): string => `UAV-${String(index + 1).padStart(2, '0')}`

const parkingSpot = (index: number): Vec3 =>
  vec3(
    ((index % PARKING_COLUMNS) - (PARKING_COLUMNS - 1) / 2) * PARKING_SPACING_M,
    -Math.floor(index / PARKING_COLUMNS) * PARKING_SPACING_M - 10,
    0,
  )

export function createSwarm(config: SimConfig, rng: Rng): SwarmState {
  const total = config.activeCount + config.reserveCount
  const drones = Array.from({ length: total }, (_, i): SimDrone => {
    const active = i < config.activeCount
    const home = parkingSpot(i)
    return {
      id: droneIdFor(i),
      role: active ? 'active' : 'reserve',
      slot: active ? i : null,
      position: home,
      velocity: ZERO,
      home,
      battery: active ? randomBetween(rng, 45, 100) : 100,
      gpsErrorM: VITALS.gpsNominalM,
      motorHealth: active ? randomBetween(rng, 0.8, 1) : 1,
    }
  })
  return {
    timeS: 0,
    formation: config.initialFormation ?? 'v',
    constraints: DEFAULT_CONSTRAINTS,
    target: vec3(0, 120, config.cruiseAltM),
    headingRad: 0,
    drones,
    gimbals: Object.fromEntries(drones.map((d) => [d.id, config.gimbal ?? NADIR_GIMBAL])),
  }
}

/** World-space position of every formation slot. */
export function slotTargets(state: SwarmState): readonly Vec3[] {
  const activeCount = state.drones.filter((d) => d.role === 'active').length
  const spacing = slotSpacing(state.constraints.minSeparationM)
  return formationOffsets(state.formation, activeCount, spacing).map((o) =>
    add(state.target, rotateToHeading(o, state.headingRad)),
  )
}

export function targetFor(drone: SimDrone, slots: readonly Vec3[]): Vec3 {
  if (drone.role !== 'active' || drone.slot === null) return drone.home
  return slots[drone.slot] ?? drone.position
}

const onFinalApproach = (d: SimDrone): boolean =>
  d.role === 'returning' && Math.hypot(d.position.x - d.home.x, d.position.y - d.home.y) < FINAL_APPROACH_M

/** Re-numbers active slots 0..n-1 in their existing order so the formation closes gaps. */
export function compactSlots(drones: readonly SimDrone[]): readonly SimDrone[] {
  const order = drones
    .filter((d) => d.role === 'active')
    .sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0))
    .map((d) => d.id)
  return drones.map((d) => (d.role === 'active' ? { ...d, slot: order.indexOf(d.id) } : d))
}

/** Failsafe: drones that are nearly flat leave the formation and fly home on their own. */
function applyBatteryFailsafe(drones: readonly SimDrone[]): readonly SimDrone[] {
  const depleted = drones.some((d) => d.role === 'active' && d.battery < BATTERY_FAILSAFE_PCT)
  if (!depleted) return drones
  return compactSlots(
    drones.map((d): SimDrone =>
      d.role === 'active' && d.battery < BATTERY_FAILSAFE_PCT ? { ...d, role: 'returning', slot: null } : d,
    ),
  )
}

function fly(drone: SimDrone, target: Vec3, neighbours: readonly Vec3[], state: SwarmState, dt: number): SimDrone {
  const velocity = steer({
    position: drone.position,
    velocity: drone.velocity,
    target,
    neighbours: onFinalApproach(drone) ? [] : neighbours,
    constraints: state.constraints,
    dt,
  })
  const next = add(drone.position, scale(velocity, dt))
  const position = vec3(next.x, next.y, Math.max(0, next.z))
  const landed = drone.role === 'returning' && distance(position, drone.home) < LANDED_TOLERANCE_M
  return landed
    ? { ...drone, role: 'reserve', slot: null, position: drone.home, velocity: ZERO }
    : { ...drone, position, velocity }
}

/** Advances the whole swarm by `dt` seconds. Pure: returns a new state. */
export function stepSwarm(state: SwarmState, dt: number, rng: Rng): SwarmState {
  const slots = slotTargets(state)
  // A drone's own position is at distance 0 and ignored by separationForce, so one shared list suffices.
  const airborne = state.drones.filter((d) => d.role !== 'reserve').map((d) => d.position)
  const drones = state.drones.map((d) => {
    if (d.role === 'reserve') return updateVitals(d, dt, rng)
    return updateVitals(fly(d, targetFor(d, slots), airborne, state, dt), dt, rng)
  })
  return { ...state, timeS: state.timeS + dt, drones: applyBatteryFailsafe(drones) }
}
