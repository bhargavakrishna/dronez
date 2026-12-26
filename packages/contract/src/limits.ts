/**
 * Operating limits shared by the simulator (validation) and the UI (slider ranges).
 * Keeping them in one place guarantees the UI can never offer a value the server rejects.
 */
export const CONSTRAINT_LIMITS = {
  minSeparationM: { min: 2, max: 25, step: 1 },
  maxSpeedMps: { min: 1, max: 25, step: 0.5 },
  avoidance: { min: 0, max: 1, step: 0.05 },
} as const

export const ALTITUDE_LIMITS_M = { min: 10, max: 200 } as const

export const DRONE_ID_PATTERN = /^[A-Z]{1,4}-\d{1,4}$/

/** Camera gimbal: pitch is degrees below the horizon (90 = straight down), yaw is relative to the drone's heading. */
export const GIMBAL_LIMITS = {
  pitchDeg: { min: 10, max: 90, step: 5 },
  yawOffsetDeg: { min: -180, max: 180, step: 15 },
} as const
