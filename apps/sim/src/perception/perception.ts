import type { Detection, GeoPosition, ImagePoint } from '@dronez/contract'
import { enuToGeo } from '../math/geo'
import { vec3, type Vec3 } from '../math/vector'
import type { Rng } from '../math/rng'
import type { SceneKind } from '../video/scene'
import { droneHeadingRad, gimbalOf, type SwarmState } from '../swarm/swarm'
import { DEFAULT_CATALOG, DEFAULT_INTERNAL_CATALOG, type AnomalyProfile, type InternalAnomalyProfile } from './catalog'
import { internalToDetection, stepInternal, type InternalState } from './internal'
import { createCamera, project, type Camera } from './camera'
import { observe } from './sensor'
import { isLost, updateTracks, type Track, type TrackerState } from './tracker'
import { createWorld, expireObjects, moveObjects, spawnObject, type WorldObject } from './world'

export interface PerceptionConfig {
  readonly catalog: readonly AnomalyProfile[]
  readonly internalCatalog: readonly InternalAnomalyProfile[]
  readonly objectCount: number
  readonly radiusM: number
  readonly seedNear: Vec3
  readonly seedNearCount: number
  /** New ground anomalies appearing near the swarm, per minute. 0 disables. */
  readonly spawnPerMin: number
  /** How long a spawned ground anomaly stays in the scene, seconds [min, max]. */
  readonly spawnTtlS: readonly [number, number]
  /** Cap on live spawned objects so a long run cannot grow without bound. */
  readonly maxSpawned: number
  /** On-board anomalies raised per airborne drone, per minute. 0 disables. */
  readonly internalPerDronePerMin: number
  /** The setting cameras look at; scenery only, it does not change what the AI finds. */
  readonly scene?: SceneKind
  /** Site watchlist name. Set = face recognition runs on people; absent = off. */
  readonly watchlist?: string
}

export const DEFAULT_PERCEPTION: PerceptionConfig = {
  catalog: DEFAULT_CATALOG,
  internalCatalog: DEFAULT_INTERNAL_CATALOG,
  objectCount: 18,
  radiusM: 450,
  seedNear: vec3(0, 120, 0),
  seedNearCount: 4,
  spawnPerMin: 4,
  spawnTtlS: [45, 120],
  maxSpawned: 30,
  internalPerDronePerMin: 0.4,
}

export interface PerceptionState {
  readonly objects: readonly WorldObject[]
  readonly tracker: TrackerState
  readonly internal: InternalState
  readonly nextObjectSeq: number
}

export function createPerception(config: PerceptionConfig, rng: Rng): PerceptionState {
  const objects = createWorld(
    config.catalog,
    {
      count: config.objectCount,
      radiusM: config.radiusM,
      seedNear: config.seedNear,
      seedNearCount: config.seedNearCount,
    },
    rng,
  )
  return {
    objects,
    tracker: { tracks: [], nextSeq: 1 },
    internal: { active: [], nextSeq: 1 },
    nextObjectSeq: objects.length + 1,
  }
}

const centroid = (ps: readonly Vec3[]): Vec3 =>
  vec3(ps.reduce((s, p) => s + p.x, 0) / ps.length, ps.reduce((s, p) => s + p.y, 0) / ps.length, 0)

/** Occasionally drops a new anomaly near the active swarm so the operator keeps getting fresh findings. */
function maybeSpawn(
  state: PerceptionState,
  swarm: SwarmState,
  config: PerceptionConfig,
  dt: number,
  rng: Rng,
): PerceptionState {
  const active = swarm.drones.filter((d) => d.role === 'active' && d.position.z > 5).map((d) => d.position)
  const spawned = state.objects.filter((o) => o.expiresAtS !== null).length
  if (active.length === 0 || spawned >= config.maxSpawned) return state
  if (rng() >= (config.spawnPerMin / 60) * dt) return state
  const obj = spawnObject(
    config.catalog,
    { id: `obj-${state.nextObjectSeq}`, near: centroid(active), timeS: swarm.timeS, ttlS: config.spawnTtlS },
    rng,
  )
  return obj ? { ...state, objects: [...state.objects, obj], nextObjectSeq: state.nextObjectSeq + 1 } : state
}

/** Moves and churns the world, lets every airborne drone look, fuses what they saw, and runs on-board models. Pure. */
export function stepPerception(
  state: PerceptionState,
  swarm: SwarmState,
  config: PerceptionConfig,
  dt: number,
  rng: Rng,
): PerceptionState {
  const churned = maybeSpawn({ ...state, objects: expireObjects(state.objects, swarm.timeS) }, swarm, config, dt, rng)
  const objects = moveObjects(churned.objects, config.radiusM, dt, rng)
  const airborne = swarm.drones.filter((d) => d.role !== 'reserve')
  const viewers = airborne.map((d) => ({
    id: d.id,
    position: d.position,
    headingRad: droneHeadingRad(d, swarm),
    gimbal: gimbalOf(swarm, d.id),
    gpsErrorM: d.gpsErrorM,
  }))
  const faces = config.watchlist !== undefined
  const observations = viewers.flatMap((v) => observe(v, objects, rng, { faces }))
  const cameras = new Map(viewers.map((v) => [v.id, createCamera(v.position, v.headingRad, v.gimbal)]))
  const profiles = new Map(objects.map((o) => [o.id, o.profile]))
  const internal = stepInternal(
    state.internal,
    airborne.filter((d) => d.position.z > 5).map((d) => d.id),
    config.internalCatalog,
    config.internalPerDronePerMin / 60,
    swarm.timeS,
    dt,
    rng,
  )
  return {
    ...churned,
    objects,
    tracker: withImageTrails(updateTracks(state.tracker, observations, profiles, swarm.timeS, dt), cameras),
    internal,
  }
}

const r = (v: number, digits: number): number => Number(v.toFixed(digits))

/** The track's ground trace (plus where it is now) as each observing camera sees it. */
export function imageTrail(cam: Camera, points: readonly Vec3[]): readonly ImagePoint[] {
  return points.flatMap((p) => {
    const uv = project(cam, p.x, p.y, 0)
    if (!uv || uv[0] < 0 || uv[0] > 1 || uv[1] < 0 || uv[1] > 1) return []
    return [{ x: r(uv[0], 4), y: r(uv[1], 4) }]
  })
}

function withImageTrails(tracker: TrackerState, cameras: ReadonlyMap<string, Camera>): TrackerState {
  const tracks = tracker.tracks.map((t) => {
    if (t.trail.length === 0 || t.observers.length === 0) return t
    const path = [...t.trail, t.smooth]
    const observers = t.observers.map((o) => {
      const cam = cameras.get(o.droneId)
      const trail = cam && o.bbox ? imageTrail(cam, path) : []
      return trail.length >= 2 ? { ...o, trail } : o
    })
    return { ...t, observers }
  })
  return { ...tracker, tracks }
}

function toDetection(t: Track, timeS: number, origin: GeoPosition, watchlist: string | undefined): Detection {
  const g = enuToGeo(origin, t.position)
  const track = t.trail.length >= 1 ? [...t.trail, t.smooth].map((p) => enuToGeo(origin, p)) : []
  const face =
    t.face && watchlist !== undefined ? { ...t.face, ...(t.face.status === 'match' ? { list: watchlist } : {}) } : null
  return {
    id: t.id,
    label: t.profile.label,
    sensor: t.profile.sensor,
    // A watchlist match is always critical, whatever the base label's severity.
    severity: face?.status === 'match' ? 'critical' : t.profile.severity,
    confidence: r(t.confidence, 3),
    position: { lat: r(g.lat, 7), lon: r(g.lon, 7), alt: r(g.alt, 1) },
    observers: t.observers.map(({ trail, ...o }) => ({
      ...o,
      confidence: r(o.confidence, 3),
      ...(trail ? { trail: [...trail] } : {}),
    })),
    corroboration: t.confirmedBy.length >= 2 ? 'swarm' : 'single',
    confirmedBy: [...t.confirmedBy],
    status: isLost(t, timeS) ? 'lost' : 'tracking',
    firstSeenS: r(t.firstSeenS, 2),
    lastSeenS: r(t.lastSeenS, 2),
    ...(t.profile.attributes ? { attributes: { ...t.profile.attributes } } : {}),
    ...(track.length >= 2 ? { track: track.map((p) => ({ lat: r(p.lat, 7), lon: r(p.lon, 7) })) } : {}),
    ...(face ? { face } : {}),
  }
}

const MAX_DETECTIONS = 200

/** Ground tracks and on-board anomalies in one stream: live first, then by severity and confidence. */
export function toDetections(
  state: PerceptionState,
  timeS: number,
  origin: GeoPosition,
  watchlist?: string,
): Detection[] {
  const rank = { critical: 0, warning: 1, info: 2 } as const
  return [
    ...state.tracker.tracks.map((t) => toDetection(t, timeS, origin, watchlist)),
    ...state.internal.active.map((a) => internalToDetection(a, timeS)),
  ]
    .sort(
      (a, b) =>
        Number(a.status === 'lost') - Number(b.status === 'lost') ||
        rank[a.severity] - rank[b.severity] ||
        b.confidence - a.confidence,
    )
    .slice(0, MAX_DETECTIONS)
}
