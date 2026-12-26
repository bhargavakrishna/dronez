import { describe, expect, it } from 'vitest'
import { distanceM, needsRecentre } from './mapFollow'

const hyd = { lat: 17.4474, lon: 78.3762 }

describe('map follow', () => {
  it('measures short distances in metres', () => {
    expect(distanceM(hyd, { ...hyd, lat: hyd.lat + 0.001 })).toBeCloseTo(111.2, 0)
    expect(distanceM(hyd, { ...hyd, lon: hyd.lon + 0.001 })).toBeCloseTo(106.1, 0)
  })
  it('leaves the map still for small movements and recentres when the drone nears the edge', () => {
    expect(needsRecentre(null, hyd, 400)).toBe(true)
    expect(needsRecentre(hyd, { ...hyd, lat: hyd.lat + 0.0003 }, 400)).toBe(false)
    expect(needsRecentre(hyd, { ...hyd, lat: hyd.lat + 0.001 }, 400)).toBe(true)
  })
})
