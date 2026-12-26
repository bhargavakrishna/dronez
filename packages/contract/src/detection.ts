import { z } from 'zod'
import { DRONE_ID_PATTERN } from './limits'

/**
 * AI anomaly / detection stream. Deliberately model-agnostic: labels, sensor kinds and
 * attributes are free-form so any perception pipeline (object detector, thermal anomaly,
 * RF classifier, telemetry anomaly model...) can publish into the same console.
 */

export const DETECTION_LIMITS = {
  maxLabelLength: 48,
  /** Points in a live trace (image-space per observer, ground-space per detection). */
  maxTrailPoints: 32,
  maxObservers: 32,
  maxAttributes: 12,
  maxDetections: 200,
} as const

/** Printable text only: no markup, no control characters. Rendered as text, never HTML. */
const SAFE_TEXT = /^[\p{L}\p{N} _.,:;()#%/+-]+$/u
const safeText = (max: number) => z.string().min(1).max(max).regex(SAFE_TEXT)

const droneId = z.string().regex(DRONE_ID_PATTERN)
const unit = z.number().min(0).max(1)

export const severityLevelSchema = z.enum(['info', 'warning', 'critical'])
export const corroborationSchema = z.enum(['single', 'swarm'])
export const trackStatusSchema = z.enum(['tracking', 'lost'])

/** Normalised image-space box (0..1, origin top-left) in the observing drone's sensor frame. */
export const bboxSchema = z.object({ x: unit, y: unit, w: unit, h: unit })

/** A point in the observing drone's image, normalised like a bbox. */
export const imagePointSchema = z.object({ x: unit, y: unit })

export const observationSchema = z.object({
  droneId,
  confidence: unit,
  /** Absent for non-imaging sensors (RF, acoustic, telemetry models). */
  bbox: bboxSchema.optional(),
  /** Live trace: where the object has been, as seen in this camera now, oldest first. */
  trail: z.array(imagePointSchema).max(DETECTION_LIMITS.maxTrailPoints).optional(),
})

/** Ground trace of a moving anomaly, oldest first. */
export const trackPointSchema = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })

/**
 * Result of a face-recognition model against the deployment's own watchlist (gallery).
 * Carries a gallery subject id, never a name or a face image: identities stay in the
 * customer's system of record.
 */
export const faceResultSchema = z.object({
  status: z.enum(['match', 'no_match']),
  subjectId: z
    .string()
    .regex(/^[\w.-]{1,32}$/)
    .optional(),
  /** Which watchlist the subject is on, e.g. "Trespass notice". */
  list: safeText(32).optional(),
  /** Best similarity score against the gallery, 0..1. */
  similarity: unit,
  /** Drone whose camera resolved the face. */
  droneId,
  seenS: z.number().min(0),
  /** A person's decision on a match. Absent on servers without review. */
  review: z.enum(['pending', 'confirmed', 'rejected']).optional(),
  sightingId: z.uuid().optional(),
})

export const detectionSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[\w:.-]+$/),
  /** Whatever the model calls it: "person", "smoke plume", "rf emitter", "crack"... */
  label: safeText(DETECTION_LIMITS.maxLabelLength),
  /** Producing sensor or model family: "eo", "thermal", "lidar", "rf", "telemetry"... */
  sensor: safeText(24),
  severity: severityLevelSchema,
  /** Fused confidence across every observer. */
  confidence: unit,
  /** Absent when the anomaly is not geolocated (e.g. a drone-internal fault model). */
  position: z
    .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), alt: z.number() })
    .optional(),
  /** Drones seeing it right now, with their own confidence and box. */
  observers: z.array(observationSchema).max(DETECTION_LIMITS.maxObservers),
  /** single: one drone has ever reported it. swarm: independently confirmed by 2+ drones. */
  corroboration: corroborationSchema,
  confirmedBy: z.array(droneId).max(DETECTION_LIMITS.maxObservers),
  status: trackStatusSchema,
  firstSeenS: z.number().min(0),
  lastSeenS: z.number().min(0),
  /** Small bag of model-specific extras shown verbatim (temperature, plate, speed...). */
  attributes: z
    .record(safeText(24), z.union([z.number(), safeText(64)]))
    .refine((r) => Object.keys(r).length <= DETECTION_LIMITS.maxAttributes, 'Too many attributes')
    .optional(),
  /** Live ground trace for moving anomalies. */
  track: z.array(trackPointSchema).max(DETECTION_LIMITS.maxTrailPoints).optional(),
  /** Face recognition, when a model resolved this person's face. */
  face: faceResultSchema.optional(),
})

/**
 * Optional live media for a drone. Only http(s) URLs: rendered via <img>/<video>, never injected.
 * - mjpeg: multipart JPEG over HTTP (most IP cameras, many gateways)
 * - video: a file or stream the browser plays natively (MP4/WebM; HLS on Safari)
 * - whep:  WebRTC egress (WHEP) endpoint, e.g. MediaMTX converting RTSP from the drone
 */
export const MEDIA_KINDS = ['mjpeg', 'video', 'whep'] as const
export const mediaStreamSchema = z.object({
  kind: z.enum(MEDIA_KINDS),
  url: z
    .string()
    .max(2048)
    .refine((u) => /^https?:\/\//i.test(u), 'Stream URL must be http(s)'),
})
