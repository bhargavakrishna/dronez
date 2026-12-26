import { describe, expect, it } from 'vitest'
import { compassName, formatDistance, measureFrom } from './measure'

const drone = { lat: 17.4474, lon: 78.3762, alt: 40 }

describe('distance from the drone', () => {
  it('measures along the ground and through the air', () => {
    const m = measureFrom(drone, { lat: drone.lat + 0.001, lon: drone.lon })
    expect(m.groundM).toBeCloseTo(111.2, 0)
    expect(m.directM).toBeCloseTo(118.2, 0)
    expect(measureFrom(drone, drone)).toMatchObject({ groundM: 0, directM: 40 })
  })
  it('says which way the point is', () => {
    const towards = (north: number, east: number) => compassName(measureFrom(drone, { lat: drone.lat + north, lon: drone.lon + east }).bearingDeg)
    expect([towards(1e-3, 0), towards(0, 1e-3), towards(-1e-3, 0), towards(0, -1e-3), towards(1e-3, -1e-3), towards(1e-3, -1e-5)]).toEqual([
      'north', 'east', 'south', 'west', 'north-west', 'north',
    ])
  })
  it('writes short and long distances', () => {
    expect([0, 84.4, 999.4, 999.6, 1534].map(formatDistance)).toEqual(['0 m', '84 m', '999 m', '1.00 km', '1.53 km'])
  })
})
