import type { z } from 'zod'
import type {
  alertActionSchema,
  alertKindSchema,
  alertSchema,
  commandSchema,
  commLinkSchema,
  constraintsSchema,
  droneRoleSchema,
  droneTelemetrySchema,
  errorMessageSchema,
  formationSchema,
  geoPositionSchema,
  gimbalSchema,
  serverMessageSchema,
  severitySchema,
  snapshotMessageSchema,
} from './schemas'
import type {
  bboxSchema,
  corroborationSchema,
  detectionSchema,
  faceResultSchema,
  imagePointSchema,
  mediaStreamSchema,
  observationSchema,
  trackPointSchema,
  severityLevelSchema,
} from './detection'
import type {
  loginResponseSchema,
  mediaClipSchema,
  missionSchema,
  operatorRoleSchema,
  operatorSchema,
  siteSchema,
  welcomeMessageSchema,
} from './session'

export * from './detection'
export * from './session'
export * from './limits'
export * from './schemas'
export * from './device'
export * from './recognition'

export type Formation = z.infer<typeof formationSchema>
export type DroneRole = z.infer<typeof droneRoleSchema>
export type AlertKind = z.infer<typeof alertKindSchema>
export type Severity = z.infer<typeof severitySchema>
export type GeoPosition = z.infer<typeof geoPositionSchema>
export type SwarmConstraints = z.infer<typeof constraintsSchema>
export type Command = z.infer<typeof commandSchema>
export type Gimbal = z.infer<typeof gimbalSchema>
export type DroneTelemetry = z.infer<typeof droneTelemetrySchema>
export type CommLink = z.infer<typeof commLinkSchema>
export type AlertAction = z.infer<typeof alertActionSchema>
export type Alert = z.infer<typeof alertSchema>
export type SnapshotMessage = z.infer<typeof snapshotMessageSchema>
export type ErrorMessage = z.infer<typeof errorMessageSchema>
export type ServerMessage = z.infer<typeof serverMessageSchema>
export type Detection = z.infer<typeof detectionSchema>
export type Observation = z.infer<typeof observationSchema>
export type BBox = z.infer<typeof bboxSchema>
export type Corroboration = z.infer<typeof corroborationSchema>
export type SeverityLevel = z.infer<typeof severityLevelSchema>
export type DroneMediaStream = z.infer<typeof mediaStreamSchema>
export type OperatorRole = z.infer<typeof operatorRoleSchema>
export type Operator = z.infer<typeof operatorSchema>
export type LoginResponse = z.infer<typeof loginResponseSchema>
export type Mission = z.infer<typeof missionSchema>
export type Site = z.infer<typeof siteSchema>
export type WelcomeMessage = z.infer<typeof welcomeMessageSchema>
export type FaceResult = z.infer<typeof faceResultSchema>
export type ImagePoint = z.infer<typeof imagePointSchema>
export type TrackPoint = z.infer<typeof trackPointSchema>
export type MediaClip = z.infer<typeof mediaClipSchema>
