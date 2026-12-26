import { z } from 'zod'
import { detectionSchema, DETECTION_LIMITS, mediaStreamSchema } from './detection'
import { sightingMessageSchema } from './recognition'
import { welcomeMessageSchema } from './session'
import { ALTITUDE_LIMITS_M, CONSTRAINT_LIMITS, DRONE_ID_PATTERN, GIMBAL_LIMITS } from './limits'

export const FORMATIONS = ['v', 'grid', 'ring', 'dispersion'] as const

export const formationSchema = z.enum(FORMATIONS)
export const droneRoleSchema = z.enum(['active', 'reserve', 'returning'])
export const alertKindSchema = z.enum(['low_battery', 'gps_drift', 'motor_degradation', 'link_loss'])
export const severitySchema = z.enum(['warning', 'critical'])

const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const droneId = z.string().regex(DRONE_ID_PATTERN)

export const geoPositionSchema = z.object({
  lat: latitude,
  lon: longitude,
  alt: z.number().min(-500).max(10_000),
})

const limit = (l: { min: number; max: number }) => z.number().min(l.min).max(l.max)

export const constraintsSchema = z.object({
  minSeparationM: limit(CONSTRAINT_LIMITS.minSeparationM),
  maxSpeedMps: limit(CONSTRAINT_LIMITS.maxSpeedMps),
  avoidance: limit(CONSTRAINT_LIMITS.avoidance),
})

/* ---------------------------------- Commands (UI -> sim) ---------------------------------- */

export const setFormationSchema = z.object({ type: z.literal('set_formation'), formation: formationSchema })
export const setConstraintsSchema = z.object({ type: z.literal('set_constraints'), constraints: constraintsSchema })
export const moveToSchema = z.object({
  type: z.literal('move_to'),
  position: z.object({
    lat: latitude,
    lon: longitude,
    alt: limit(ALTITUDE_LIMITS_M),
  }),
})
export const swapWithReserveSchema = z.object({ type: z.literal('swap_with_reserve'), droneId })
export const returnToBaseSchema = z.object({ type: z.literal('return_to_base'), droneId })

export const gimbalSchema = z.object({
  pitchDeg: limit(GIMBAL_LIMITS.pitchDeg),
  yawOffsetDeg: limit(GIMBAL_LIMITS.yawOffsetDeg),
})

/** Points one drone's camera (or every drone's, when droneId is omitted). */
export const setGimbalSchema = z.object({
  type: z.literal('set_gimbal'),
  droneId: droneId.optional(),
  gimbal: gimbalSchema,
})

export const commandSchema = z.discriminatedUnion('type', [
  setGimbalSchema,
  setFormationSchema,
  setConstraintsSchema,
  moveToSchema,
  swapWithReserveSchema,
  returnToBaseSchema,
])

/* --------------------------------- Server messages (sim -> UI) --------------------------------- */

export const droneTelemetrySchema = z.object({
  id: droneId,
  role: droneRoleSchema,
  position: geoPositionSchema,
  speedMps: z.number().min(0),
  headingDeg: z.number().min(0).max(360),
  battery: z.number().min(0).max(100),
  gpsErrorM: z.number().min(0),
  motorHealth: z.number().min(0).max(1),
  /** Projected positions over the next few seconds: the drone's declared intent. */
  intent: z.array(geoPositionSchema),
  /** Camera pointing. Defaults to straight down for gateways that do not report a gimbal. */
  gimbal: gimbalSchema.default({ pitchDeg: 90, yawOffsetDeg: 0 }),
  /** Live sensor feed, when the gateway exposes one. The console falls back to a synthetic view. */
  stream: mediaStreamSchema.optional(),
  /** Set by gateways with real drones. Absent = simulated, always current. */
  link: z.object({ online: z.boolean(), lastSeenAt: z.number() }).optional(),
  /** Real camera frames are available from the server (POST /api/video/ticket). */
  camera: z.object({ live: z.boolean() }).optional(),
  /** Vitals the airframe does not report. Their values are placeholders: show "n/a". */
  unreported: z.array(z.enum(['motorHealth'])).optional(),
})

export const commLinkSchema = z.object({
  a: droneId,
  b: droneId,
  quality: z.number().min(0).max(1),
})

export const alertActionSchema = z.object({
  label: z.string(),
  command: commandSchema,
})

export const alertSchema = z.object({
  id: z.string(),
  droneId,
  kind: alertKindSchema,
  severity: severitySchema,
  message: z.string(),
  action: alertActionSchema.nullable(),
})

export const snapshotMessageSchema = z.object({
  type: z.literal('snapshot'),
  timeS: z.number().min(0),
  healthScore: z.number().min(0).max(100),
  formation: formationSchema,
  constraints: constraintsSchema,
  target: geoPositionSchema,
  base: geoPositionSchema,
  drones: z.array(droneTelemetrySchema),
  links: z.array(commLinkSchema),
  alerts: z.array(alertSchema),
  /** AI anomaly tracks. Defaults to empty so gateways without perception still validate. */
  detections: z.array(detectionSchema).max(DETECTION_LIMITS.maxDetections).default([]),
})

export const errorMessageSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
})

export const serverMessageSchema = z.discriminatedUnion('type', [
  snapshotMessageSchema,
  errorMessageSchema,
  welcomeMessageSchema,
  sightingMessageSchema,
])
