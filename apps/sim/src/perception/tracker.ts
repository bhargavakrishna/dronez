import type { BBox, FaceResult, ImagePoint } from '@dronez/contract'
import { vec3, type Vec3 } from '../math/vector'
import type { AnomalyProfile } from './catalog'
import { mergeFace } from './faces'
import type { RawObservation } from './sensor'

export interface TrackObserver {
  readonly droneId: string
  readonly confidence: number
  readonly bbox?: BBox
  /** Live trace projected into this drone's camera. */
  readonly trail?: readonly ImagePoint[]
}

export interface Track {
  readonly id: string
  readonly objectId: string
  readonly profile: AnomalyProfile
  readonly confidence: number
  readonly position: Vec3
  readonly observers: readonly TrackObserver[]
  readonly confirmedBy: readonly string[]
  readonly firstSeenS: number
  readonly lastSeenS: number
  /** Position smoothed over frames so GPS jitter does not draw a fake path. */
  readonly smooth: Vec3
  /** Ground trace of a moving track, oldest first. */
  readonly trail: readonly Vec3[]
  readonly face?: FaceResult
}

export const TRACKER = {
  /** A new track needs this fused confidence before it is published (suppresses flicker). */
  birthConfidence: 0.5,
  smoothing: 0.35,
  decayPerS: 0.05,
  lostAfterS: 2,
  dropAfterS: 30,
  maxConfirmers: 32,
  maxTracks: 200,
  trailSmoothing: 0.2,
  /** A new trace point needs this much movement since the last one. */
  trailStepM: 2,
  trailMaxPoints: 20,
} as const

/** Independent-evidence fusion: P(any detector right) = 1 - Π(1 - c_i). */
export const fuseConfidence = (cs: readonly number[]): number => 1 - cs.reduce((p, c) => p * (1 - c), 1)

const mean = (ps: readonly Vec3[]): Vec3 =>
  vec3(ps.reduce((s, p) => s + p.x, 0) / ps.length, ps.reduce((s, p) => s + p.y, 0) / ps.length, 0)

const groupBy = (obs: readonly RawObservation[]): ReadonlyMap<string, readonly RawObservation[]> =>
  obs.reduce(
    (m, o) => new Map(m).set(o.objectId, [...(m.get(o.objectId) ?? []), o]),
    new Map<string, readonly RawObservation[]>(),
  )

const toObserver = ({ droneId, confidence, bbox }: RawObservation): TrackObserver =>
  bbox ? { droneId, confidence, bbox } : { droneId, confidence }

const lerp = (a: Vec3, b: Vec3, k: number): Vec3 => vec3(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, 0)

/** Only movers leave a trace; a point is added once the smoothed position has moved a step. */
function extendTrail(track: Track, smooth: Vec3): readonly Vec3[] {
  if (track.profile.speedMps === 0) return track.trail
  const last = track.trail[track.trail.length - 1]
  if (last && Math.hypot(smooth.x - last.x, smooth.y - last.y) < TRACKER.trailStepM) return track.trail
  return [...track.trail, smooth].slice(-TRACKER.trailMaxPoints)
}

function faceOf(track: Track, obs: readonly RawObservation[], timeS: number): FaceResult | undefined {
  return obs.reduce<FaceResult | undefined>((f, o) => (o.face ? mergeFace(f, o.face, o.droneId, timeS) : f), track.face)
}

function refresh(track: Track, obs: readonly RawObservation[], timeS: number): Track {
  const fused = fuseConfidence(obs.map((o) => o.confidence))
  const confirmedBy = [...new Set([...track.confirmedBy, ...obs.map((o) => o.droneId)])].slice(0, TRACKER.maxConfirmers)
  const position = mean(obs.map((o) => o.estimate))
  const smooth = lerp(track.smooth, position, TRACKER.trailSmoothing)
  const face = faceOf(track, obs, timeS)
  return {
    ...track,
    confidence: track.confidence + (fused - track.confidence) * TRACKER.smoothing,
    position,
    observers: obs.map(toObserver),
    confirmedBy,
    lastSeenS: timeS,
    smooth,
    trail: extendTrail(track, smooth),
    ...(face ? { face } : {}),
  }
}

const decay = (track: Track, dt: number): Track => ({
  ...track,
  observers: [],
  confidence: Math.max(0, track.confidence - TRACKER.decayPerS * dt),
})

export interface TrackerState {
  readonly tracks: readonly Track[]
  readonly nextSeq: number
}

/** Advances every track by one frame of observations. Pure. */
export function updateTracks(
  state: TrackerState,
  observations: readonly RawObservation[],
  profiles: ReadonlyMap<string, AnomalyProfile>,
  timeS: number,
  dt: number,
): TrackerState {
  const byObject = groupBy(observations)
  const known = new Set(state.tracks.map((t) => t.objectId))
  const updated = state.tracks
    .map((t) => {
      const obs = byObject.get(t.objectId)
      return obs ? refresh(t, obs, timeS) : decay(t, dt)
    })
    .filter((t) => timeS - t.lastSeenS <= TRACKER.dropAfterS)

  const births = [...byObject.entries()]
    .filter(
      ([objectId, obs]) =>
        !known.has(objectId) && fuseConfidence(obs.map((o) => o.confidence)) >= TRACKER.birthConfidence,
    )
    .flatMap(([objectId, obs]) => {
      const profile = profiles.get(objectId)
      return profile ? [{ objectId, obs, profile }] : []
    })
    .map(({ objectId, obs, profile }, i): Track => {
      const position = mean(obs.map((o) => o.estimate))
      const seed: Track = {
        id: `trk-${state.nextSeq + i}`,
        objectId,
        profile,
        confidence: fuseConfidence(obs.map((o) => o.confidence)),
        position,
        smooth: position,
        trail: [],
        observers: [],
        confirmedBy: [],
        firstSeenS: timeS,
        lastSeenS: timeS,
      }
      return refresh(seed, obs, timeS)
    })

  return { tracks: [...updated, ...births].slice(-TRACKER.maxTracks), nextSeq: state.nextSeq + births.length }
}

export const isLost = (t: Track, timeS: number): boolean => timeS - t.lastSeenS > TRACKER.lostAfterS
