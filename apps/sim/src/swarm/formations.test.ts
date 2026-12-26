import { CONSTRAINT_LIMITS, FORMATIONS } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { distance } from '../math/vector'
import { loadConfig } from '../config'
import { formationOffsets, slotSpacing } from './formations'

const minPairDistance = (points: ReturnType<typeof formationOffsets>): number => {
  let min = Infinity
  points.forEach((a, i) => points.slice(i + 1).forEach((b) => (min = Math.min(min, distance(a, b)))))
  return min
}

describe('formationOffsets', () => {
  it.each(FORMATIONS)('%s returns one slot per drone', (formation) => {
    expect(formationOffsets(formation, 9, 10)).toHaveLength(9)
  })

  it.each(FORMATIONS)('%s keeps every slot pair at least one spacing apart', (formation) => {
    expect(minPairDistance(formationOffsets(formation, 15, 10))).toBeGreaterThanOrEqual(10 - 1e-9)
  })

  it.each(FORMATIONS)('%s keeps every slot within radio range of a neighbour at max separation', (formation) => {
    const { commRangeM } = loadConfig({}).sim
    const slots = formationOffsets(formation, 30, slotSpacing(CONSTRAINT_LIMITS.minSeparationM.max))
    slots.forEach((a, i) => {
      const nearest = Math.min(...slots.filter((_, j) => j !== i).map((b) => distance(a, b)))
      expect(nearest).toBeLessThan(commRangeM)
    })
  })

  it('returns no slots for an empty swarm', () => {
    expect(formationOffsets('grid', 0, 10)).toEqual([])
  })

  it('puts the V leader at the apex with wings behind', () => {
    const [leader, ...wings] = formationOffsets('v', 5, 10)
    expect(leader).toEqual({ x: 0, y: 0, z: 0 })
    expect(wings.every((w) => w.y < 0)).toBe(true)
    expect(wings.filter((w) => w.x < 0)).toHaveLength(2)
  })

  it('places ring slots on a common radius', () => {
    const radii = formationOffsets('ring', 8, 10).map((p) => Math.hypot(p.x, p.y))
    radii.forEach((r) => expect(r).toBeCloseTo(radii[0] ?? 0))
  })

  it('staggers dispersion altitudes', () => {
    const altitudes = new Set(formationOffsets('dispersion', 6, 10).map((p) => p.z))
    expect(altitudes.size).toBeGreaterThan(1)
  })
})

describe('slotSpacing', () => {
  it('doubles the minimum separation with a floor', () => {
    expect(slotSpacing(10)).toBe(20)
    expect(slotSpacing(2)).toBe(8)
  })
})
