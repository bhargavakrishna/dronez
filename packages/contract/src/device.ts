import { z } from 'zod'
import { detectionSchema } from './detection'
import { commandSchema, droneTelemetrySchema } from './schemas'

/**
 * Drone uplink (WSS /ingest). The drone dials out with `Authorization: Bearer <device key>`; its
 * tenant, site and id come from that key and nothing it sends can change them.
 * Text frames are the JSON messages below. Binary frames are single JPEG images.
 */
export const DEVICE_LIMITS = { maxFrameBytes: 1024 * 1024, maxTelemetryHz: 10, maxDetections: 100 } as const

export const deviceTelemetrySchema = droneTelemetrySchema
  .pick({ position: true, speedMps: true, gpsErrorM: true, battery: true, role: true, gimbal: true })
  .extend({
    type: z.literal('telemetry'),
    // position.alt is metres ABOVE THE TAKE-OFF POINT, never GPS/MSL height: move_to uses the same datum.
    headingDeg: z.number().min(-720).max(720),
    /** Leave out when the airframe cannot report it; the console then shows "n/a", not "healthy". */
    motorHealth: z.number().min(0).max(1).optional(),
    intent: droneTelemetrySchema.shape.intent.max(20).default([]),
    /** Horizontal field of view, used to estimate where on the ground a face is. */
    hfovDeg: z.number().min(5).max(170).default(70),
  })

/** Onboard AI results. Face data is ignored here: only the server may claim a watchlist match. */
export const deviceDetectionsSchema = z.object({
  type: z.literal('detections'),
  /** Drone's own clock, seconds, on the same scale as firstSeenS / lastSeenS. */
  timeS: z.number().min(0),
  detections: z.array(detectionSchema).max(DEVICE_LIMITS.maxDetections),
})

export const deviceAckSchema = z.object({
  type: z.literal('ack'),
  id: z.string().min(1).max(64),
  error: z.string().max(200).nullable(),
})

export const deviceMessageSchema = z.discriminatedUnion('type', [
  deviceTelemetrySchema,
  deviceDetectionsSchema,
  deviceAckSchema,
])

/** The drone must ignore a command received after `expiresAt` and must ack every one it receives. */
export const deviceDownlinkSchema = z.discriminatedUnion('type', [
  /** `serverTime` (ms) lets the drone judge `expiresAt` by the server's clock, not its own. */
  z.object({ type: z.literal('hello'), droneId: z.string(), siteId: z.string(), epoch: z.number().int(), serverTime: z.number() }),
  z.object({ type: z.literal('command'), id: z.string(), expiresAt: z.number(), command: commandSchema }),
])

export type DeviceTelemetry = z.infer<typeof deviceTelemetrySchema>
export type DeviceMessage = z.infer<typeof deviceMessageSchema>
export type DeviceDownlink = z.infer<typeof deviceDownlinkSchema>
