import { describe, expect, it } from 'vitest'
import { distance, length, vec3, ZERO } from '../math/vector'
import { projectIntent, separationForce, steer } from './steering'

const constraints = { minSeparationM: 10, maxSpeedMps: 8, avoidance: 0.6 }

describe('separationForce', () => {
  it('is zero when neighbours are outside the bubble', () => {
    expect(separationForce(ZERO, [vec3(100, 0, 0)], 10)).toEqual(ZERO)
  })

  it('pushes away from a close neighbour', () => {
    const force = separationForce(ZERO, [vec3(5, 0, 0)], 10)
    expect(force.x).toBeLessThan(0)
  })

  it('ignores coincident points rather than producing NaN', () => {
    expect(separationForce(ZERO, [ZERO], 10)).toEqual(ZERO)
  })
})

describe('steer', () => {
  it('accelerates toward the target without exceeding max speed', () => {
    const v = steer({ position: ZERO, velocity: ZERO, target: vec3(0, 500, 0), neighbours: [], constraints, dt: 10 })
    expect(v.y).toBeGreaterThan(0)
    expect(length(v)).toBeLessThanOrEqual(constraints.maxSpeedMps + 1e-9)
  })

  it('slows down on arrival', () => {
    const v = steer({ position: ZERO, velocity: ZERO, target: vec3(0, 1, 0), neighbours: [], constraints, dt: 1 })
    expect(length(v)).toBeLessThan(1)
  })

  it('applies no repulsion when avoidance is zero', () => {
    const base = { position: ZERO, velocity: ZERO, target: ZERO, constraints: { ...constraints, avoidance: 0 }, dt: 1 }
    expect(steer({ ...base, neighbours: [vec3(2, 0, 0)] })).toEqual(steer({ ...base, neighbours: [] }))
  })
})

describe('projectIntent', () => {
  it('returns one point per step, approaching the target', () => {
    const target = vec3(0, 100, 30)
    const path = projectIntent({ position: ZERO, velocity: ZERO, target, constraints }, 6, 1)
    expect(path).toHaveLength(6)
    const last = path[path.length - 1] ?? ZERO
    expect(distance(last, target)).toBeLessThan(distance(ZERO, target))
  })

  it('returns an empty path for a zero horizon', () => {
    expect(projectIntent({ position: ZERO, velocity: ZERO, target: ZERO, constraints }, 0, 1)).toEqual([])
  })
})
