import { GIMBAL_LIMITS, type Gimbal } from '@dronez/contract'

export interface GimbalPreset {
  readonly id: string
  readonly label: string
  readonly gimbal: Gimbal
}

/** One-click camera poses for common inspection jobs. */
export const GIMBAL_PRESETS: readonly GimbalPreset[] = [
  { id: 'down', label: 'Straight down', gimbal: { pitchDeg: 90, yawOffsetDeg: 0 } },
  { id: 'ahead', label: 'Inspect ahead', gimbal: { pitchDeg: 35, yawOffsetDeg: 0 } },
  { id: 'left', label: 'Look left', gimbal: { pitchDeg: 30, yawOffsetDeg: -90 } },
  { id: 'right', label: 'Look right', gimbal: { pitchDeg: 30, yawOffsetDeg: 90 } },
  { id: 'horizon', label: 'Horizon', gimbal: { pitchDeg: 12, yawOffsetDeg: 0 } },
]

const clamp = (v: number, l: { min: number; max: number }): number => Math.min(l.max, Math.max(l.min, v))

/** Keeps a draft pose inside what the server accepts, so a command is never rejected. */
export const clampGimbal = (g: Gimbal): Gimbal => ({
  pitchDeg: clamp(Math.round(g.pitchDeg), GIMBAL_LIMITS.pitchDeg),
  yawOffsetDeg: clamp(Math.round(g.yawOffsetDeg), GIMBAL_LIMITS.yawOffsetDeg),
})

export const sameGimbal = (a: Gimbal, b: Gimbal): boolean =>
  a.pitchDeg === b.pitchDeg && a.yawOffsetDeg === b.yawOffsetDeg

const panText = (yaw: number): string => {
  if (yaw === 0) return 'ahead'
  if (Math.abs(yaw) === 180) return 'behind'
  return `${Math.abs(yaw)}° ${yaw < 0 ? 'left' : 'right'}`
}

/** Plain-language camera pose for the HUD: "Straight down", "35° down · ahead". */
export function gimbalLabel(g: Gimbal): string {
  if (g.pitchDeg >= 90)
    return g.yawOffsetDeg === 0 ? 'Straight down' : `Straight down · turned ${panText(g.yawOffsetDeg)}`
  return `${g.pitchDeg}° down · ${panText(g.yawOffsetDeg)}`
}
