import { detectionSchema } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { createRng } from '../math/rng'
import { vec3 } from '../math/vector'
import { createSwarm, type SimConfig } from '../swarm/swarm'
import { createEngine } from '../swarm/engine'
import type { AnomalyProfile } from './catalog'
import { createPerception, DEFAULT_PERCEPTION, stepPerception, toDetections } from './perception'
import { createCamera, NADIR, project, rayDir, screenBox } from './camera'
import { boxFor, footprintRadiusM, observe } from './sensor'
import { fuseConfidence, isLost, TRACKER, updateTracks } from './tracker'
import { createWorld, moveObjects, type WorldObject } from './world'

const always = () => 0 // rng that always "hits" and gives minimum noise
const profile = (over: Partial<AnomalyProfile> = {}): AnomalyProfile => ({
  label: 'anything at all',
  sensor: 'eo',
  severity: 'warning',
  sizeM: 4,
  speedMps: 0,
  visibility: 0.9,
  ...over,
})
const obj = (id: string, x: number, y: number, p = profile()): WorldObject => ({
  id,
  profile: p,
  position: vec3(x, y, 0),
  headingRad: 0,
  expiresAtS: null,
})
const viewer = (id: string, x: number, y: number, z = 40) => ({
  id,
  position: vec3(x, y, z),
  headingRad: 0,
  gimbal: NADIR,
  gpsErrorM: 0,
})
const origin = { lat: 12.97, lon: 77.59, alt: 0 }

describe('sensor', () => {
  it('sees objects inside the camera view only', () => {
    const r = footprintRadiusM(40)
    const seen = observe(viewer('UAV-01', 0, 0), [obj('a', 0, 0), obj('b', r + 5, 0)], always)
    expect(seen.map((o) => o.objectId)).toEqual(['a'])
  })

  it('sees nothing while parked', () => {
    expect(observe(viewer('UAV-01', 0, 0, 0), [obj('a', 0, 0)], always)).toEqual([])
  })

  it('gives imaging sensors a box and non-imaging sensors none, with longer range', () => {
    const r = footprintRadiusM(40)
    const [eo] = observe(viewer('UAV-01', 0, 0), [obj('a', 0, 0)], always)
    const [rf] = observe(viewer('UAV-01', 0, 0), [obj('b', r * 2, 0, profile({ sensor: 'rf' }))], always)
    expect(eo?.bbox).toBeDefined()
    expect(rf?.bbox).toBeUndefined()
  })

  it('tilting the gimbal up finds objects far ahead that a nadir camera misses', () => {
    const far = obj('far', 0, 80)
    const down = observe(viewer('UAV-01', 0, 0, 25), [far], always)
    const oblique = observe({ ...viewer('UAV-01', 0, 0, 25), gimbal: { pitchDeg: 20, yawOffsetDeg: 0 } }, [far], always)
    expect(down).toEqual([])
    expect(oblique.map((o) => o.objectId)).toEqual(['far'])
  })

  it('panning the gimbal looks sideways', () => {
    const right = obj('r', 60, 0)
    const ahead = { ...viewer('UAV-01', 0, 0, 25), gimbal: { pitchDeg: 25, yawOffsetDeg: 0 } }
    expect(observe(ahead, [right], always)).toEqual([])
    expect(observe({ ...ahead, gimbal: { pitchDeg: 25, yawOffsetDeg: 90 } }, [right], always)).toHaveLength(1)
  })

  it('boxes ahead-of-drone objects in the top of a nadir frame, rotating with heading', () => {
    const cam = createCamera(vec3(0, 0, 40), 0, NADIR)
    expect(boxFor(cam, obj('a', 0, 15))!.bbox.y).toBeLessThan(0.5)
    const east = createCamera(vec3(0, 0, 40), Math.PI / 2, NADIR)
    expect(boxFor(east, obj('a', 15, 0))!.bbox.y).toBeLessThan(0.5)
    const centred = boxFor(cam, obj('c', 0, 0))!.bbox
    expect(centred.x + centred.w / 2).toBeCloseTo(0.5, 2)
  })
})

describe('camera', () => {
  it('projects the point straight below a nadir camera to the centre and round-trips rays', () => {
    const cam = createCamera(vec3(5, 5, 30), 0.7, NADIR)
    expect(project(cam, 5, 5, 0)![0]).toBeCloseTo(0.5)
    const [u, v] = project(cam, 12, -3, 0)!
    const d = rayDir(cam, u, v)
    const t = -30 / d[2]
    expect(5 + t * d[0]).toBeCloseTo(12)
    expect(5 + t * d[1]).toBeCloseTo(-3)
  })

  it('puts the horizon in an oblique frame and hides things behind the camera', () => {
    const cam = createCamera(vec3(0, 0, 20), 0, { pitchDeg: 20, yawOffsetDeg: 0 })
    expect(project(cam, 0, -50, 0)).toBeNull()
    const near = project(cam, 0, 30, 0)!
    const far = project(cam, 0, 300, 0)!
    expect(far[1]).toBeLessThan(near[1]) // farther = higher in the frame
  })

  it('clips boxes that straddle the camera plane instead of filling the frame', () => {
    const cam = createCamera(vec3(0, 0, 22), 0, { pitchDeg: 35, yawOffsetDeg: 0 })
    // a car beside and slightly behind the drone: out of view below the frame
    expect(screenBox(cam, 0, -14, 0, { hx: 0.9, hy: 2.2, h: 1.45 })).toBeNull()
    expect(screenBox(cam, 0, 400, 0, { hx: 0.9, hy: 2.2, h: 1.45 })).toBeNull() // beyond range
  })
})

describe('tracker', () => {
  const profiles = new Map([['a', profile()]])
  const seen = (droneId: string, confidence = 0.8) => ({ objectId: 'a', droneId, confidence, estimate: vec3(1, 1, 0) })

  it('fuses independent confidences', () => {
    expect(fuseConfidence([0.5, 0.5])).toBeCloseTo(0.75)
    expect(fuseConfidence([])).toBe(0)
  })

  it('does not publish a weak first sighting', () => {
    expect(updateTracks({ tracks: [], nextSeq: 1 }, [seen('UAV-01', 0.3)], profiles, 1, 0.1).tracks).toEqual([])
  })

  it('starts single and becomes swarm-corroborated when a second drone confirms', () => {
    const s1 = updateTracks({ tracks: [], nextSeq: 1 }, [seen('UAV-01')], profiles, 1, 0.1)
    expect(s1.tracks[0]?.confirmedBy).toEqual(['UAV-01'])
    const s2 = updateTracks(s1, [seen('UAV-01'), seen('UAV-02')], profiles, 1.1, 0.1)
    expect(s2.tracks).toHaveLength(1)
    expect(s2.tracks[0]?.confirmedBy).toEqual(['UAV-01', 'UAV-02'])
    expect(s2.tracks[0]?.observers).toHaveLength(2)
  })

  it('marks a track lost, then drops it', () => {
    const s1 = updateTracks({ tracks: [], nextSeq: 1 }, [seen('UAV-01')], profiles, 1, 0.1)
    const s2 = updateTracks(s1, [], profiles, 1 + TRACKER.lostAfterS + 0.5, 0.1)
    expect(s2.tracks[0]?.observers).toEqual([])
    expect(isLost(s2.tracks[0]!, 1 + TRACKER.lostAfterS + 0.5)).toBe(true)
    expect(updateTracks(s2, [], profiles, 1 + TRACKER.dropAfterS + 1, 0.1).tracks).toEqual([])
  })

  it('ignores observations of unknown objects', () => {
    const s = updateTracks({ tracks: [], nextSeq: 1 }, [{ ...seen('UAV-01'), objectId: 'zzz' }], profiles, 1, 0.1)
    expect(s.tracks).toEqual([])
  })
})

describe('world', () => {
  it('seeds objects near the swarm start and works with any catalog', () => {
    const world = createWorld(
      [profile({ label: 'crop disease' })],
      { count: 5, radiusM: 300, seedNear: vec3(0, 120, 0), seedNearCount: 2 },
      createRng(3),
    )
    expect(world).toHaveLength(5)
    expect(Math.hypot(world[0]!.position.x, world[0]!.position.y - 120)).toBeLessThanOrEqual(30)
    expect(createWorld([], { count: 5, radiusM: 300, seedNear: vec3(), seedNearCount: 0 }, createRng(3))).toEqual([])
  })

  it('moves movers, keeps statics still, and turns escapees home', () => {
    const mover = obj('m', 0, 0, profile({ speedMps: 2 }))
    const still = obj('s', 5, 5)
    const escapee = obj('e', 0, 1000, profile({ speedMps: 2 }))
    const [m, s, e] = moveObjects([mover, still, escapee], 500, 1, createRng(1))
    expect(m!.position).not.toEqual(mover.position)
    expect(s).toBe(still)
    expect(e!.position.y).toBeLessThan(1000)
  })
})

describe('perception end to end', () => {
  const config: SimConfig = {
    origin,
    activeCount: 6,
    reserveCount: 2,
    cruiseAltM: 40,
    commRangeM: 250,
    intentHorizonS: 6,
    geofenceRadiusM: 5000,
  }

  it('produces contract-valid detections once the swarm reaches the seeded area', () => {
    const engine = createEngine(config, 7)
    Array.from({ length: 600 }).forEach(() => engine.step(0.05))
    const { detections } = engine.snapshot()
    expect(detections.length).toBeGreaterThan(0)
    detections.forEach((d) => expect(detectionSchema.safeParse(d).success).toBe(true))
  })

  it('never mutates the previous state', () => {
    const rng = createRng(1)
    const swarm = createSwarm(config, rng)
    const state = createPerception(DEFAULT_PERCEPTION, rng)
    const before = JSON.stringify(state)
    stepPerception(state, swarm, DEFAULT_PERCEPTION, 0.1, rng)
    expect(JSON.stringify(state)).toBe(before)
    expect(toDetections(state, 0, origin)).toEqual([])
  })

  it('attaches per-drone stream URLs when configured', () => {
    const engine = createEngine({ ...config, stream: { kind: 'mjpeg', urlTemplate: 'https://gw.local/{id}.mjpg' } }, 1)
    expect(engine.snapshot().drones[0]?.stream).toEqual({ kind: 'mjpeg', url: 'https://gw.local/UAV-01.mjpg' })
  })
})
