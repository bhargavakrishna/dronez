import type { BBox } from '@dronez/contract'
import { vec3, type Vec3 } from '../math/vector'
import { randomBetween, type Rng } from '../math/rng'
import { extentsFor, shapeFor } from '../video/shapes'
import { CAMERA, createCamera, screenBox, type Camera, type Gimbal } from './camera'
import { NON_IMAGING_SENSORS } from './catalog'
import { isPerson, recogniseFace, type FaceObservation } from './faces'
import type { WorldObject } from './world'

export const SENSOR = {
  minAltM: 5,
  /** Chance per frame that the detector fires on an in-view object (scaled by visibility). */
  hitRate: 0.85,
  /** Non-imaging sensors (RF, acoustic) hear in every direction, out to this many altitudes. */
  nonImagingRangeAlts: 2.25,
  nonImagingMinRangeM: 60,
  /** Objects smaller than this on a 320 px wide frame are too small to classify. */
  minApparentPx: 3,
  referenceWidthPx: 320,
} as const

export interface Viewer {
  readonly id: string
  readonly position: Vec3
  /** Drone heading (radians clockwise from north); the gimbal pans relative to it. */
  readonly headingRad: number
  readonly gimbal: Gimbal
  readonly gpsErrorM: number
}

export interface RawObservation {
  readonly objectId: string
  readonly droneId: string
  readonly confidence: number
  readonly bbox?: BBox
  /** The drone's estimate of where the object is (true position + its own GPS error). */
  readonly estimate: Vec3
  /** Face-recognition result when this camera resolved a person's face. */
  readonly face?: FaceObservation
}

export interface ObserveOptions {
  /** Run face recognition on people (site setting). */
  readonly faces?: boolean
}

/** Ground half-width covered by a nadir camera at this altitude. */
export const footprintRadiusM = (altM: number): number => altM * Math.tan(CAMERA.hfovRad / 2)

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** Where an object appears in a camera, as the detector would box it; null when not visible. */
export function boxFor(
  cam: Camera,
  o: WorldObject,
): { readonly bbox: BBox; readonly centred: number; readonly apparentPx: number; readonly rangeM: number } | null {
  const e = extentsFor(shapeFor(o.profile.label).kind, o.profile.sizeM)
  const sb = screenBox(cam, o.position.x, o.position.y, o.headingRad, e)
  if (!sb) return null
  const cx = (sb.x0 + sb.x1) / 2
  const cy = (sb.y0 + sb.y1) / 2
  // The detector needs the object's centre in frame, not just a sliver at the edge.
  if (cx < 0 || cx > 1 || cy < 0 || cy > 1) return null
  const x0 = clamp01(sb.x0)
  const y0 = clamp01(sb.y0)
  const w = clamp01(sb.x1) - x0
  const h = clamp01(sb.y1) - y0
  const apparentPx = Math.max(w * SENSOR.referenceWidthPx, h * SENSOR.referenceWidthPx * 0.75)
  if (apparentPx < SENSOR.minApparentPx) return null
  const centred = 1 - Math.min(1, Math.hypot(cx - 0.5, cy - 0.5) / 0.7071)
  return { bbox: { x: x0, y: y0, w, h }, centred, apparentPx, rangeM: sb.rangeM }
}

/** One drone looking at the world for one frame. */
export function observe(
  viewer: Viewer,
  objects: readonly WorldObject[],
  rng: Rng,
  options: ObserveOptions = {},
): readonly RawObservation[] {
  const alt = viewer.position.z
  if (alt < SENSOR.minAltM) return []
  const cam = createCamera(viewer.position, viewer.headingRad, viewer.gimbal)
  const hearing = Math.max(SENSOR.nonImagingMinRangeM, alt * SENSOR.nonImagingRangeAlts)
  return objects.flatMap((o): RawObservation[] => {
    let quality: number
    let bbox: BBox | undefined
    let rangeM = 0
    if (NON_IMAGING_SENSORS.has(o.profile.sensor)) {
      const d = Math.hypot(o.position.x - viewer.position.x, o.position.y - viewer.position.y)
      if (d > hearing) return []
      quality = 0.55 + 0.45 * (1 - d / hearing)
    } else {
      const seen = boxFor(cam, o)
      if (!seen) return []
      bbox = seen.bbox
      rangeM = seen.rangeM
      // Bigger on screen and nearer the centre = easier to classify.
      quality = 0.5 + 0.3 * seen.centred + 0.2 * Math.min(1, seen.apparentPx / 40)
    }
    if (rng() > SENSOR.hitRate * o.profile.visibility) return []
    const confidence = clamp01(o.profile.visibility * quality + randomBetween(rng, -0.06, 0.06))
    const err = viewer.gpsErrorM
    const estimate = vec3(o.position.x + randomBetween(rng, -err, err), o.position.y + randomBetween(rng, -err, err), 0)
    const base = { objectId: o.id, droneId: viewer.id, confidence, estimate }
    const face = bbox && options.faces && isPerson(o) ? faceAt(viewer, o, rangeM, rng) : null
    return [{ ...base, ...(bbox ? { bbox } : {}), ...(face ? { face } : {}) }]
  })
}

function faceAt(viewer: Viewer, o: WorldObject, rangeM: number, rng: Rng): FaceObservation | null {
  const horizontal = Math.hypot(o.position.x - viewer.position.x, o.position.y - viewer.position.y)
  // Face height ~1.6 m: the angle from the person's eyes up to the drone.
  const depressionDeg = (Math.atan2(viewer.position.z - 1.6, horizontal) * 180) / Math.PI
  return recogniseFace(o.id, rangeM, depressionDeg, rng)
}
