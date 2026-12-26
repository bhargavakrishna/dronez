import { describe, expect, it } from 'vitest'
import { enuToGeo, geoToEnu, wrapLongitude } from './geo'
import { createRng, randomBetween } from './rng'
import { clampLength, distance, headingDegOf, length, normalize, rotateToHeading, vec3, ZERO } from './vector'

describe('vector', () => {
  it('normalizes and handles the zero vector', () => {
    expect(length(normalize(vec3(3, 4, 0)))).toBeCloseTo(1)
    expect(normalize(ZERO)).toEqual(ZERO)
  })

  it('clamps only when longer than max', () => {
    expect(clampLength(vec3(1, 0, 0), 5)).toEqual(vec3(1, 0, 0))
    expect(length(clampLength(vec3(10, 0, 0), 5))).toBeCloseTo(5)
  })

  it('rotates forward offsets to the compass heading', () => {
    const east = rotateToHeading(vec3(0, 1, 0), Math.PI / 2)
    expect(east.x).toBeCloseTo(1)
    expect(east.y).toBeCloseTo(0)
    const rightWhenFacingEast = rotateToHeading(vec3(1, 0, 0), Math.PI / 2)
    expect(rightWhenFacingEast.y).toBeCloseTo(-1)
  })

  it('computes compass headings', () => {
    expect(headingDegOf(vec3(0, 1, 0))).toBeCloseTo(0)
    expect(headingDegOf(vec3(1, 0, 0))).toBeCloseTo(90)
    expect(headingDegOf(vec3(-1, 0, 0))).toBeCloseTo(270)
  })

  it('measures distance', () => {
    expect(distance(vec3(0, 0, 0), vec3(0, 3, 4))).toBeCloseTo(5)
  })
})

describe('geo', () => {
  const origin = { lat: 12.97, lon: 77.59, alt: 0 }

  it('round-trips ENU <-> geodetic', () => {
    const p = vec3(250, -120, 40)
    const back = geoToEnu(origin, enuToGeo(origin, p))
    expect(back.x).toBeCloseTo(p.x, 6)
    expect(back.y).toBeCloseTo(p.y, 6)
    expect(back.z).toBeCloseTo(p.z, 6)
  })

  it('wraps longitudes across the antimeridian', () => {
    expect(wrapLongitude(181)).toBeCloseTo(-179)
    expect(wrapLongitude(-181)).toBeCloseTo(179)
    const dateline = { lat: 0, lon: 179.9999, alt: 0 }
    const east = enuToGeo(dateline, vec3(100, 0, 0))
    expect(east.lon).toBeLessThan(-179)
    expect(geoToEnu(dateline, east).x).toBeCloseTo(100, 3)
  })

  it('moves north when y increases', () => {
    expect(enuToGeo(origin, vec3(0, 1000, 0)).lat).toBeGreaterThan(origin.lat)
  })
})

describe('rng', () => {
  it('is deterministic for a seed and stays in range', () => {
    const a = createRng(7)
    const b = createRng(7)
    const values = Array.from({ length: 100 }, () => a())
    expect(values).toEqual(Array.from({ length: 100 }, () => b()))
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true)
  })

  it('scales into a range', () => {
    const v = randomBetween(createRng(1), 10, 20)
    expect(v).toBeGreaterThanOrEqual(10)
    expect(v).toBeLessThan(20)
  })
})
