import { detectionSchema } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { createRng } from '../math/rng'
import { vec3 } from '../math/vector'
import { createEngine } from '../swarm/engine'
import type { SimConfig } from '../swarm/swarm'
import type { AnomalyProfile } from './catalog'
import { createCamera } from './camera'
import { enrolledSubject, FACE, mergeFace, recogniseFace } from './faces'
import { DEFAULT_PERCEPTION, imageTrail } from './perception'
import { observe } from './sensor'
import { TRACKER, updateTracks, type TrackerState } from './tracker'
import type { WorldObject } from './world'

const person: AnomalyProfile = {
  label: 'person',
  sensor: 'eo',
  severity: 'warning',
  sizeM: 2,
  speedMps: 1.2,
  visibility: 0.9,
}
const always = () => 0
const enrolledId = Array.from({ length: 200 }, (_, i) => `obj-${i}`).find((id) => enrolledSubject(id) !== null)!
const strangerId = Array.from({ length: 200 }, (_, i) => `obj-${i}`).find((id) => enrolledSubject(id) === null)!

describe('face recognition model', () => {
  it('enrols a stable minority of people with fictional gallery ids', () => {
    const ids = Array.from({ length: 1000 }, (_, i) => enrolledSubject(`obj-${i}`))
    const share = ids.filter(Boolean).length / ids.length
    expect(share).toBeGreaterThan(FACE.watchlistShare - 0.05)
    expect(share).toBeLessThan(FACE.watchlistShare + 0.05)
    expect(enrolledSubject(enrolledId)).toMatch(/^WL-\d{4}$/)
    expect(enrolledSubject(enrolledId)).toBe(enrolledSubject(enrolledId))
  })

  it('needs a close, side-on view', () => {
    expect(recogniseFace(enrolledId, FACE.maxRangeM + 1, 30, always)).toBeNull()
    expect(recogniseFace(enrolledId, 10, 85, always)).toBeNull() // top of the head
    expect(recogniseFace(enrolledId, 10, 30, createRng(1))?.subjectId).toBe(enrolledSubject(enrolledId))
  })

  it('never matches someone who is not on the watchlist', () => {
    const rng = createRng(4)
    Array.from({ length: 50 }).forEach(() => {
      const r = recogniseFace(strangerId, 5, 20, rng)
      expect(r?.subjectId).toBeNull()
      expect(r!.similarity).toBeLessThan(FACE.matchThreshold)
    })
  })

  it('keeps the best match and upgrades a no-match', () => {
    const none = mergeFace(undefined, { similarity: 0.3, subjectId: null }, 'UAV-01', 1)
    expect(none.status).toBe('no_match')
    expect(mergeFace(none, { similarity: 0.2, subjectId: null }, 'UAV-02', 2)).toMatchObject({ similarity: 0.2, seenS: 2 })
    const match = mergeFace(none, { similarity: 0.8, subjectId: 'WL-1234' }, 'UAV-02', 3)
    expect(match).toMatchObject({ status: 'match', subjectId: 'WL-1234', droneId: 'UAV-02' })
    expect(mergeFace(match, { similarity: 0.4, subjectId: null }, 'UAV-01', 4)).toBe(match)
    expect(mergeFace(match, { similarity: 0.9, subjectId: 'WL-1234' }, 'UAV-03', 5).similarity).toBe(0.9)
  })
})

describe('sensor faces', () => {
  const oblique = {
    id: 'UAV-01',
    position: vec3(0, 0, 12),
    headingRad: 0,
    gimbal: { pitchDeg: 30, yawOffsetDeg: 0 },
    gpsErrorM: 0,
  }
  const target = (id: string): WorldObject => ({
    id,
    profile: person,
    position: vec3(0, 20, 0),
    headingRad: 0,
    expiresAtS: null,
  })

  it('reports a face only when the site turns recognition on', () => {
    expect(observe(oblique, [target(enrolledId)], createRng(2))[0]?.face).toBeUndefined()
    const [seen] = observe(oblique, [target(enrolledId)], createRng(2), { faces: true })
    expect(seen?.face?.subjectId).toBe(enrolledSubject(enrolledId))
  })

  it('cannot see a face from straight above', () => {
    const above = { ...oblique, position: vec3(0, 20, 30), gimbal: { pitchDeg: 90, yawOffsetDeg: 0 } }
    const [seen] = observe(above, [target(enrolledId)], createRng(2), { faces: true })
    expect(seen).toBeDefined()
    expect(seen?.face).toBeUndefined()
  })

  it('ignores things that are not people', () => {
    const car = { ...target(enrolledId), profile: { ...person, label: 'vehicle', sizeM: 5 } }
    expect(observe(oblique, [car], createRng(2), { faces: true })[0]?.face).toBeUndefined()
  })
})

describe('live trace', () => {
  const profiles = new Map([['a', person]])
  const at = (x: number, y: number, t: number) => ({
    objectId: 'a',
    droneId: 'UAV-01',
    confidence: 0.9,
    estimate: vec3(x, y, 0),
    t,
  })

  it('builds a ground trace for movers only', () => {
    const steps = Array.from({ length: 80 }, (_, i) => at(0, i * 0.5, i * 0.5))
    const end = steps.reduce((s, o) => updateTracks(s, [o], profiles, o.t, 0.5), { tracks: [], nextSeq: 1 } as TrackerState)
    const trail = end.tracks[0]!.trail
    expect(trail.length).toBeGreaterThan(5)
    expect(trail.length).toBeLessThanOrEqual(TRACKER.trailMaxPoints)
    expect(trail[trail.length - 1]!.y).toBeGreaterThan(trail[0]!.y)
    const still = new Map([['a', { ...person, speedMps: 0 }]])
    const s2 = steps.reduce((s, o) => updateTracks(s, [o], still, o.t, 0.5), { tracks: [], nextSeq: 1 } as TrackerState)
    expect(s2.tracks[0]!.trail).toEqual([])
  })

  it('projects the trace into the camera and drops points outside the frame', () => {
    const cam = createCamera(vec3(0, 0, 30), 0, { pitchDeg: 45, yawOffsetDeg: 0 })
    const pts = imageTrail(cam, [vec3(0, 20, 0), vec3(0, 30, 0), vec3(0, -50, 0)])
    expect(pts).toHaveLength(2)
    expect(pts[1]!.y).toBeLessThan(pts[0]!.y) // farther = higher in the frame
  })

  it('publishes traces and face results that satisfy the contract', () => {
    const config: SimConfig = {
      origin: { lat: 12.97, lon: 77.75, alt: 0 },
      activeCount: 6,
      reserveCount: 0,
      cruiseAltM: 14,
      commRangeM: 250,
      intentHorizonS: 6,
      geofenceRadiusM: 5000,
      gimbal: { pitchDeg: 35, yawOffsetDeg: 0 },
    }
    const engine = createEngine(config, 11, {
      ...DEFAULT_PERCEPTION,
      catalog: [person],
      objectCount: 30,
      seedNear: vec3(0, 40, 0),
      seedNearCount: 30,
      watchlist: 'Trespass notice',
    })
    const all = Array.from({ length: 900 }).flatMap((_, i) => {
      engine.step(0.05)
      return i % 20 === 0 ? engine.snapshot().detections : []
    })
    all.forEach((d) => expect(detectionSchema.safeParse(d).success).toBe(true))
    expect(all.some((d) => (d.track?.length ?? 0) >= 2)).toBe(true)
    expect(all.some((d) => d.observers.some((o) => (o.trail?.length ?? 0) >= 2))).toBe(true)
    const faced = all.filter((d) => d.face)
    expect(faced.length).toBeGreaterThan(0)
    faced
      .filter((d) => d.face!.status === 'match')
      .forEach((d) => {
        expect(d.severity).toBe('critical')
        expect(d.face!.list).toBe('Trespass notice')
      })
  })
})
