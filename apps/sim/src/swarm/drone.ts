import type { DroneRole } from '@dronez/contract'
import { length, type Vec3 } from '../math/vector'
import { randomBetween, type Rng } from '../math/rng'

export interface SimDrone {
  readonly id: string
  readonly role: DroneRole
  /** Index into the current formation's slot list; null when not flying in formation. */
  readonly slot: number | null
  readonly position: Vec3
  readonly velocity: Vec3
  /** Parking spot at base, used by reserves and returning drones. */
  readonly home: Vec3
  readonly battery: number
  readonly gpsErrorM: number
  readonly motorHealth: number
}

export const VITALS = {
  idleDrainPctPerS: 0.03,
  drainPctPerMps: 0.004,
  rechargePctPerS: 0.6,
  /** A reserve must be at least this charged before it can be swapped in. */
  swapReadyPct: 60,
  gpsNominalM: 1.2,
  gpsRecoveryTimeS: 30,
  motorServicePerS: 0.02,
  /** Expected anomaly events per drone per second while airborne. */
  gpsEventRate: 1 / 400,
  motorEventRate: 1 / 500,
} as const

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** Parked on the pad: charging and being serviced. */
function serviceOnGround(d: SimDrone, dt: number): SimDrone {
  return {
    ...d,
    battery: clamp(d.battery + VITALS.rechargePctPerS * dt, 0, 100),
    gpsErrorM: VITALS.gpsNominalM,
    motorHealth: clamp(d.motorHealth + VITALS.motorServicePerS * dt, 0, 1),
  }
}

/** In flight: drain the battery, let GPS error recover, and occasionally inject a fault. */
function degradeInFlight(d: SimDrone, dt: number, rng: Rng): SimDrone {
  const drain = (VITALS.idleDrainPctPerS + length(d.velocity) * VITALS.drainPctPerMps) * dt
  const recovered = VITALS.gpsNominalM + (d.gpsErrorM - VITALS.gpsNominalM) * Math.exp(-dt / VITALS.gpsRecoveryTimeS)
  const gpsEvent = rng() < VITALS.gpsEventRate * dt
  const motorEvent = rng() < VITALS.motorEventRate * dt
  return {
    ...d,
    battery: clamp(d.battery - drain, 0, 100),
    gpsErrorM: gpsEvent ? randomBetween(rng, 6, 14) : recovered,
    motorHealth: motorEvent ? clamp(d.motorHealth - randomBetween(rng, 0.25, 0.45), 0, 1) : d.motorHealth,
  }
}

export function updateVitals(d: SimDrone, dt: number, rng: Rng): SimDrone {
  return d.role === 'reserve' ? serviceOnGround(d, dt) : degradeInFlight(d, dt, rng)
}
