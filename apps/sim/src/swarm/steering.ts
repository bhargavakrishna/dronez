import type { SwarmConstraints } from '@dronez/contract'
import { add, clampLength, distance, normalize, scale, sub, ZERO, type Vec3 } from '../math/vector'

/** How hard a drone slows as it approaches its slot (1/s). */
const ARRIVAL_GAIN = 0.8
/** First-order velocity response (1/s): stands in for vehicle inertia. */
const VELOCITY_RESPONSE = 2.5
/** Repulsion starts this many minimum-separations away. */
const SEPARATION_RANGE_FACTOR = 1.5

/**
 * Sum of repulsion vectors from neighbours inside the separation bubble.
 * Each term grows linearly from 0 at the bubble edge to 1 at contact.
 */
export function separationForce(position: Vec3, neighbours: readonly Vec3[], minSeparationM: number): Vec3 {
  const range = minSeparationM * SEPARATION_RANGE_FACTOR
  return neighbours.reduce<Vec3>((acc, n) => {
    const d = distance(position, n)
    if (d === 0 || d >= range) return acc
    return add(acc, scale(normalize(sub(position, n)), (range - d) / range))
  }, ZERO)
}

export interface SteerInput {
  readonly position: Vec3
  readonly velocity: Vec3
  readonly target: Vec3
  readonly neighbours: readonly Vec3[]
  readonly constraints: SwarmConstraints
  readonly dt: number
}

/** Returns the drone's next velocity: arrive at target, push away from neighbours, respect speed cap. */
export function steer({ position, velocity, target, neighbours, constraints, dt }: SteerInput): Vec3 {
  const { maxSpeedMps, minSeparationM, avoidance } = constraints
  const toTarget = sub(target, position)
  const arrivalSpeed = Math.min(maxSpeedMps, distance(target, position) * ARRIVAL_GAIN)
  const seek = scale(normalize(toTarget), arrivalSpeed)
  const repel = scale(separationForce(position, neighbours, minSeparationM), avoidance * maxSpeedMps * 2)
  const desired = clampLength(add(seek, repel), maxSpeedMps)
  const alpha = Math.min(1, dt * VELOCITY_RESPONSE)
  return clampLength(add(velocity, scale(sub(desired, velocity), alpha)), maxSpeedMps)
}

/**
 * The drone's declared intent: where its own controller will take it over the horizon
 * if nothing else interferes. Rendered in the UI so operators can anticipate motion.
 */
export function projectIntent(
  input: Omit<SteerInput, 'neighbours' | 'dt'>,
  horizonS: number,
  stepS: number,
): readonly Vec3[] {
  const steps = Math.max(0, Math.floor(horizonS / stepS))
  const initial = { position: input.position, velocity: input.velocity, path: [] as readonly Vec3[] }
  return Array.from({ length: steps }).reduce<typeof initial>((state) => {
    const velocity = steer({ ...input, ...state, neighbours: [], dt: stepS })
    const position = add(state.position, scale(velocity, stepS))
    return { position, velocity, path: [...state.path, position] }
  }, initial).path
}
