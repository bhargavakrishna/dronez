import type { Detection } from '@dronez/contract'
import { randomBetween, type Rng } from '../math/rng'
import type { InternalAnomalyProfile } from './catalog'

/** An on-board anomaly currently raised on one drone. */
export interface InternalAnomaly {
  readonly id: string
  readonly droneId: string
  readonly profile: InternalAnomalyProfile
  readonly confidence: number
  readonly attributes: Readonly<Record<string, number>>
  readonly startS: number
  readonly endS: number
}

export interface InternalState {
  readonly active: readonly InternalAnomaly[]
  readonly nextSeq: number
}

const round = (v: number, d: number): number => Number(v.toFixed(d))

function raise(
  profile: InternalAnomalyProfile,
  droneId: string,
  seq: number,
  timeS: number,
  rng: Rng,
): InternalAnomaly {
  const attributes = Object.fromEntries(
    Object.entries(profile.ranges ?? {}).map(([k, [lo, hi]]) => [k, round(randomBetween(rng, lo, hi), 1)]),
  )
  return {
    id: `anom-${seq}`,
    droneId,
    profile,
    confidence: randomBetween(rng, profile.confidence[0], profile.confidence[1]),
    attributes,
    startS: timeS,
    endS: timeS + randomBetween(rng, profile.durationS[0], profile.durationS[1]),
  }
}

/**
 * Ends expired anomalies and raises new ones as a Poisson process per airborne drone.
 * At most one anomaly of each label per drone at a time. Pure.
 */
export function stepInternal(
  state: InternalState,
  airborne: readonly string[],
  catalog: readonly InternalAnomalyProfile[],
  ratePerDronePerS: number,
  timeS: number,
  dt: number,
  rng: Rng,
): InternalState {
  const flying = new Set(airborne)
  const still = state.active.filter((a) => a.endS > timeS && flying.has(a.droneId))
  if (catalog.length === 0) return { ...state, active: still }
  const raised = airborne.flatMap((droneId) => {
    if (rng() >= ratePerDronePerS * dt) return []
    const profile = catalog[Math.floor(rng() * catalog.length)] ?? catalog[0]!
    const duplicate = still.some((a) => a.droneId === droneId && a.profile.label === profile.label)
    return duplicate ? [] : [{ droneId, profile }]
  })
  const fresh = raised.map(({ droneId, profile }, i) => raise(profile, droneId, state.nextSeq + i, timeS, rng))
  return { active: [...still, ...fresh], nextSeq: state.nextSeq + fresh.length }
}

export function internalToDetection(a: InternalAnomaly, timeS: number): Detection {
  return {
    id: a.id,
    label: a.profile.label,
    sensor: a.profile.sensor,
    severity: a.profile.severity,
    confidence: round(a.confidence, 3),
    observers: [{ droneId: a.droneId, confidence: round(a.confidence, 3) }],
    corroboration: 'single',
    confirmedBy: [a.droneId],
    status: 'tracking',
    firstSeenS: round(a.startS, 2),
    lastSeenS: round(timeS, 2),
    ...(Object.keys(a.attributes).length > 0 ? { attributes: { ...a.attributes } } : {}),
  }
}
