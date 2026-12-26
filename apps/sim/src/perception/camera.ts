import type { Gimbal } from '@dronez/contract'
import type { Vec3 } from '../math/vector'

export type { Gimbal }

/**
 * A pinhole gimbal camera. Shared by the AI sensor model (where boxes go) and the video
 * renderer (what the picture shows), so the two always agree at any tilt or pan.
 *
 * Angles: yaw is clockwise from north (like headings); pitch is the depression below the
 * horizon, so 90° looks straight down and 20° looks far ahead (oblique inspection).
 */
export const NADIR: Gimbal = { pitchDeg: 90, yawOffsetDeg: 0 }

export const CAMERA = {
  hfovRad: (84 * Math.PI) / 180,
  aspect: 4 / 3,
  /** Nothing is drawn or detected past this slant distance (haze, resolution). */
  maxRangeM: 220,
  nearM: 0.3,
} as const

export interface Camera {
  readonly position: Vec3
  readonly right: readonly [number, number, number]
  readonly up: readonly [number, number, number]
  readonly forward: readonly [number, number, number]
  readonly tanH: number
  readonly tanV: number
}

const DEG = Math.PI / 180

export function createCamera(position: Vec3, yawRad: number, gimbal: Gimbal): Camera {
  const yaw = yawRad + gimbal.yawOffsetDeg * DEG
  const p = Math.min(90, Math.max(1, gimbal.pitchDeg)) * DEG
  const sy = Math.sin(yaw)
  const cy = Math.cos(yaw)
  const forward = [sy * Math.cos(p), cy * Math.cos(p), -Math.sin(p)] as const
  const right = [cy, -sy, 0] as const
  // up = right × forward: at nadir this is the direction of travel (top of the frame).
  const up = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ] as const
  const tanH = Math.tan(CAMERA.hfovRad / 2)
  return { position, right, up, forward, tanH, tanV: tanH / CAMERA.aspect }
}

/** Camera-space coordinates: x right, y up, z depth along the optical axis. */
export function toCamera(cam: Camera, wx: number, wy: number, wz: number): readonly [number, number, number] {
  const dx = wx - cam.position.x
  const dy = wy - cam.position.y
  const dz = wz - cam.position.z
  return [
    dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2],
    dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2],
    dx * cam.forward[0] + dy * cam.forward[1] + dz * cam.forward[2],
  ]
}

/** Normalised image position (0..1, origin top-left), or null if behind the camera. */
export function project(cam: Camera, wx: number, wy: number, wz: number): readonly [number, number] | null {
  const [x, y, z] = toCamera(cam, wx, wy, wz)
  if (z < CAMERA.nearM) return null
  return [0.5 + x / (2 * z * cam.tanH), 0.5 - y / (2 * z * cam.tanV)]
}

/** World-space ray direction through image point (u, v); not normalised, forward component = 1. */
export function rayDir(cam: Camera, u: number, v: number): readonly [number, number, number] {
  const a = (2 * u - 1) * cam.tanH
  const b = (1 - 2 * v) * cam.tanV
  return [
    cam.forward[0] + a * cam.right[0] + b * cam.up[0],
    cam.forward[1] + a * cam.right[1] + b * cam.up[1],
    cam.forward[2] + a * cam.right[2] + b * cam.up[2],
  ]
}

/** Oriented box an object occupies: half-width (x), half-length (y), height, in its own frame. */
export interface Extents {
  readonly hx: number
  readonly hy: number
  readonly h: number
}

/** The 8 corners of an object's box in world space. */
export function boxCorners(
  x: number,
  y: number,
  headingRad: number,
  e: Extents,
): readonly (readonly [number, number, number])[] {
  const c = Math.cos(headingRad)
  const s = Math.sin(headingRad)
  const out: (readonly [number, number, number])[] = []
  for (const lx of [-e.hx, e.hx]) {
    for (const ly of [-e.hy, e.hy]) {
      // object frame -> world: same convention as rotateToHeading
      const wx = x + lx * c + ly * s
      const wy = y - lx * s + ly * c
      out.push([wx, wy, 0], [wx, wy, e.h])
    }
  }
  return out
}

export interface ScreenBox {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
  /** Distance from the camera to the object's centre. */
  readonly rangeM: number
}

/**
 * Image-space bounds (0..1, unclipped) of an object's box, or null when it is out of view,
 * behind the camera or beyond range. Corners behind the camera make the box span the edge.
 */
export function screenBox(cam: Camera, x: number, y: number, headingRad: number, e: Extents): ScreenBox | null {
  const [, , zc] = toCamera(cam, x, y, e.h / 2)
  const rangeM = Math.hypot(x - cam.position.x, y - cam.position.y, e.h / 2 - cam.position.z)
  if (rangeM > CAMERA.maxRangeM || zc < -Math.max(e.hx, e.hy, e.h)) return null
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const include = (cx: number, cy: number, cz: number): void => {
    const u = 0.5 + cx / (2 * cz * cam.tanH)
    const v = 0.5 - cy / (2 * cz * cam.tanV)
    x0 = Math.min(x0, u)
    y0 = Math.min(y0, v)
    x1 = Math.max(x1, u)
    y1 = Math.max(y1, v)
  }
  const pts = boxCorners(x, y, headingRad, e).map(([wx, wy, wz]) => toCamera(cam, wx, wy, wz))
  const front = pts.filter((p) => p[2] >= CAMERA.nearM)
  if (front.length === 0) return null
  front.forEach((p) => include(p[0], p[1], p[2]))
  // Clip against the near plane: where an edge from a visible corner crosses it is the box's true screen extent.
  if (front.length < pts.length) {
    pts
      .filter((p) => p[2] < CAMERA.nearM)
      .forEach((b) => {
        front.forEach((a) => {
          const k = (a[2] - CAMERA.nearM) / (a[2] - b[2])
          include(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, CAMERA.nearM)
        })
      })
  }
  if (x1 < 0 || y1 < 0 || x0 > 1 || y0 > 1) return null
  return { x0, y0, x1, y1, rangeM }
}
