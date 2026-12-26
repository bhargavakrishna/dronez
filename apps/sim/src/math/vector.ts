/** Local East-North-Up vector in metres (x = east, y = north, z = up). */
export interface Vec3 {
  readonly x: number
  readonly y: number
  readonly z: number
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z })
export const ZERO: Vec3 = vec3()

export const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z)
export const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z)
export const scale = (a: Vec3, s: number): Vec3 => vec3(a.x * s, a.y * s, a.z * s)
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z)
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b))

export const normalize = (a: Vec3): Vec3 => {
  const len = length(a)
  return len === 0 ? ZERO : scale(a, 1 / len)
}

export const clampLength = (a: Vec3, max: number): Vec3 => {
  const len = length(a)
  return len <= max ? a : scale(a, max / len)
}

/**
 * Rotates a local offset (+y forward, +x right) to a compass heading.
 * Heading is radians clockwise from north, so heading π/2 points the formation east.
 */
export const rotateToHeading = (offset: Vec3, headingRad: number): Vec3 => {
  const cos = Math.cos(headingRad)
  const sin = Math.sin(headingRad)
  return vec3(offset.x * cos + offset.y * sin, -offset.x * sin + offset.y * cos, offset.z)
}

/** Compass heading in degrees [0, 360) of a horizontal velocity. */
export const headingDegOf = (v: Vec3): number => {
  const deg = (Math.atan2(v.x, v.y) * 180) / Math.PI
  return (deg + 360) % 360
}
