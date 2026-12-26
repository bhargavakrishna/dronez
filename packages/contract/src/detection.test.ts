import { describe, expect, it } from 'vitest'
import { detectionSchema, mediaStreamSchema } from './detection'
import { snapshotMessageSchema } from './schemas'

const base = {
  id: 'trk:1',
  label: 'smoke plume',
  sensor: 'thermal',
  severity: 'warning',
  confidence: 0.8,
  observers: [{ droneId: 'UAV-01', confidence: 0.8, bbox: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } }],
  corroboration: 'single',
  confirmedBy: ['UAV-01'],
  status: 'tracking',
  firstSeenS: 1,
  lastSeenS: 2,
}

describe('detectionSchema', () => {
  it('accepts any model label, sensor and attributes', () => {
    const custom = { ...base, label: 'RF emitter 2.4 GHz', sensor: 'rf', attributes: { band: '2.4 GHz', dbm: -61 } }
    expect(detectionSchema.safeParse(custom).success).toBe(true)
  })

  it('allows non-imaging, non-geolocated anomalies', () => {
    const r = detectionSchema.safeParse({ ...base, observers: [{ droneId: 'UAV-02', confidence: 0.6 }] })
    expect(r.success).toBe(true)
  })

  it('rejects markup in free text', () => {
    expect(detectionSchema.safeParse({ ...base, label: '<img onerror=x>' }).success).toBe(false)
    expect(detectionSchema.safeParse({ ...base, attributes: { note: '<b>' } }).success).toBe(false)
  })

  it('rejects boxes outside the frame and confidence > 1', () => {
    const badBox = { ...base, observers: [{ droneId: 'UAV-01', confidence: 0.5, bbox: { x: 1.2, y: 0, w: 0, h: 0 } }] }
    expect(detectionSchema.safeParse(badBox).success).toBe(false)
    expect(detectionSchema.safeParse({ ...base, confidence: 1.5 }).success).toBe(false)
  })

  it('caps the attribute bag', () => {
    const attributes = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`k${i}`, i]))
    expect(detectionSchema.safeParse({ ...base, attributes }).success).toBe(false)
  })

  it('carries live traces in image and ground space, capped', () => {
    const trail = [
      { x: 0.1, y: 0.2 },
      { x: 0.3, y: 0.4 },
    ]
    const track = [
      { lat: 12.97, lon: 77.75 },
      { lat: 12.9701, lon: 77.7501 },
    ]
    const ok = { ...base, track, observers: [{ ...base.observers[0], trail }] }
    expect(detectionSchema.safeParse(ok).success).toBe(true)
    const long = Array.from({ length: 33 }, () => ({ lat: 1, lon: 1 }))
    expect(detectionSchema.safeParse({ ...base, track: long }).success).toBe(false)
    const off = { ...base, observers: [{ ...base.observers[0], trail: [{ x: 1.4, y: 0 }] }] }
    expect(detectionSchema.safeParse(off).success).toBe(false)
  })

  it('accepts a face result with a gallery id, never free markup', () => {
    const face = {
      status: 'match',
      subjectId: 'WL-0042',
      list: 'Trespass notice',
      similarity: 0.91,
      droneId: 'UAV-01',
      seenS: 3,
    }
    expect(detectionSchema.safeParse({ ...base, face }).success).toBe(true)
    expect(
      detectionSchema.safeParse({ ...base, face: { ...face, status: 'no_match', subjectId: undefined } }).success,
    ).toBe(true)
    expect(detectionSchema.safeParse({ ...base, face: { ...face, subjectId: '<script>' } }).success).toBe(false)
    expect(detectionSchema.safeParse({ ...base, face: { ...face, similarity: 2 } }).success).toBe(false)
  })
})

describe('mediaStreamSchema', () => {
  it('accepts only http(s) URLs', () => {
    expect(mediaStreamSchema.safeParse({ kind: 'mjpeg', url: 'https://cam.local/uav1' }).success).toBe(true)
    expect(mediaStreamSchema.safeParse({ kind: 'video', url: 'javascript:alert(1)' }).success).toBe(false)
  })
})

describe('snapshot detections', () => {
  it('defaults to an empty list for gateways without perception', () => {
    const snap = {
      type: 'snapshot',
      timeS: 0,
      healthScore: 100,
      formation: 'v',
      constraints: { minSeparationM: 8, maxSpeedMps: 8, avoidance: 0.5 },
      target: { lat: 0, lon: 0, alt: 40 },
      base: { lat: 0, lon: 0, alt: 0 },
      drones: [],
      links: [],
      alerts: [],
    }
    expect(snapshotMessageSchema.parse(snap).detections).toEqual([])
  })
})
