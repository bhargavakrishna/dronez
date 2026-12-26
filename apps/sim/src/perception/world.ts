import { add, rotateToHeading, vec3, type Vec3 } from '../math/vector'
import { randomBetween, type Rng } from '../math/rng'
import type { AnomalyProfile } from './catalog'

/** Ground-truth thing in the world that the AI may or may not find. */
export interface WorldObject {
  readonly id: string
  readonly profile: AnomalyProfile
  readonly position: Vec3
  readonly headingRad: number
  /** Sim time when the thing leaves the scene; null = permanent. */
  readonly expiresAtS: number | null
}

export interface WorldOptions {
  readonly count: number
  readonly radiusM: number
  /** Objects seeded right where the swarm starts, so the demo shows detections immediately. */
  readonly seedNear: Vec3
  readonly seedNearCount: number
}

const randomPoint = (rng: Rng, centre: Vec3, minR: number, maxR: number): Vec3 => {
  const angle = rng() * 2 * Math.PI
  const r = randomBetween(rng, minR, maxR)
  return vec3(centre.x + Math.sin(angle) * r, centre.y + Math.cos(angle) * r, 0)
}

export function createWorld(
  catalog: readonly AnomalyProfile[],
  options: WorldOptions,
  rng: Rng,
): readonly WorldObject[] {
  if (catalog.length === 0) return []
  return Array.from({ length: options.count }, (_, i): WorldObject => {
    const near = i < options.seedNearCount
    const profile = catalog[Math.floor(rng() * catalog.length)] ?? catalog[0]!
    return {
      id: `obj-${i + 1}`,
      profile,
      position: near ? randomPoint(rng, options.seedNear, 0, 30) : randomPoint(rng, vec3(), 60, options.radiusM),
      headingRad: rng() * 2 * Math.PI,
      expiresAtS: null,
    }
  })
}

export interface SpawnOptions {
  readonly id: string
  readonly near: Vec3
  readonly timeS: number
  readonly ttlS: readonly [number, number]
}

/** A new anomaly appearing in the world (a fire starting, a person walking in...). */
export function spawnObject(catalog: readonly AnomalyProfile[], o: SpawnOptions, rng: Rng): WorldObject | null {
  if (catalog.length === 0) return null
  const profile = catalog[Math.floor(rng() * catalog.length)] ?? catalog[0]!
  return {
    id: o.id,
    profile,
    position: randomPoint(rng, o.near, 10, 70),
    headingRad: rng() * 2 * Math.PI,
    expiresAtS: o.timeS + randomBetween(rng, o.ttlS[0], o.ttlS[1]),
  }
}

export const expireObjects = (objects: readonly WorldObject[], timeS: number): readonly WorldObject[] =>
  objects.filter((o) => o.expiresAtS === null || o.expiresAtS > timeS)

const TURN_RATE_RAD_PER_S = 0.6

/** Random-walk movers; they turn back towards the centre when they reach the edge. */
export function moveObjects(
  objects: readonly WorldObject[],
  radiusM: number,
  dt: number,
  rng: Rng,
): readonly WorldObject[] {
  return objects.map((o) => {
    if (o.profile.speedMps === 0) return o
    const outside = Math.hypot(o.position.x, o.position.y) > radiusM
    const homeward = Math.atan2(-o.position.x, -o.position.y)
    const headingRad = outside ? homeward : o.headingRad + randomBetween(rng, -1, 1) * TURN_RATE_RAD_PER_S * dt
    const step = rotateToHeading(vec3(0, o.profile.speedMps * dt, 0), headingRad)
    return { ...o, headingRad, position: add(o.position, step) }
  })
}
