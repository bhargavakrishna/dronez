import type { Vec3 } from '../math/vector'
import {
  CAMERA,
  createCamera,
  project,
  rayDir,
  screenBox,
  type Camera,
  type Extents,
  type Gimbal,
} from '../perception/camera'
import type { WorldObject } from '../perception/world'
import { createProps, groundAt, hash2, type Prop, type SceneKind } from './scene'
import { coverage, extentsFor, shapeFor, VOLUME, type ShapeKind } from './shapes'

export type CameraMode = 'eo' | 'thermal'

export interface CameraScene {
  readonly position: Vec3
  /** Drone heading, radians clockwise from north. */
  readonly headingRad: number
  readonly gimbal: Gimbal
  readonly objects: readonly WorldObject[]
  readonly scene?: SceneKind
  readonly props?: readonly Prop[]
  readonly mode: CameraMode
  readonly timeS: number
}

type Style = 'box' | 'car' | 'tree' | 'pole' | 'person' | 'plume' | 'decal'
type Rgb = readonly [number, number, number]

interface Drawable {
  readonly style: Style
  readonly x: number
  readonly y: number
  readonly headingRad: number
  readonly e: Extents
  readonly color: Rgb
  readonly heat: number
  readonly kind: ShapeKind
  readonly sizeM: number
  readonly seed: number
}

/* Sun high in the south-east: lights +x/-y faces, casts shadows to the north-west. */
const SUN = (() => {
  const v = [0.45, -0.35, 0.82]
  const n = Math.hypot(v[0]!, v[1]!, v[2]!)
  return [v[0]! / n, v[1]! / n, v[2]! / n] as const
})()
const SHADOW_X = -SUN[0] / SUN[2]
const SHADOW_Y = -SUN[1] / SUN[2]
const HAZE: Rgb = [196, 204, 212]
const ZENITH: Rgb = [108, 148, 198]
const FOG_M = 320
const FAR_M = CAMERA.maxRangeM * 1.8

const hashSeed = (id: string): number => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7)
const lambert = (nx: number, ny: number, nz: number): number =>
  0.42 + 0.58 * Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2])

function fromObject(o: WorldObject): Drawable {
  const shape = shapeFor(o.profile.label)
  const volume = VOLUME[shape.kind]
  const style: Style = shape.kind === 'vehicle' ? 'car' : volume === 'solid' ? 'box' : volume
  return {
    style,
    x: o.position.x,
    y: o.position.y,
    headingRad: o.headingRad,
    e: extentsFor(shape.kind, o.profile.sizeM),
    color: shape.color,
    heat: shape.heat,
    kind: shape.kind,
    sizeM: o.profile.sizeM,
    seed: hashSeed(o.id),
  }
}

const fromProp = (p: Prop): Drawable => ({
  style: p.style,
  x: p.x,
  y: p.y,
  headingRad: p.headingRad,
  e: p.extents,
  color: p.color,
  heat: p.heat,
  kind: 'generic',
  sizeM: 2 * Math.max(p.extents.hx, p.extents.hy),
  seed: hashSeed(p.id),
})

/* ------------------------------------- ray primitives ------------------------------------- */

interface Hit {
  t: number
  nx: number
  ny: number
  nz: number
  z: number
  /** 0 = main material, 1 = secondary (glass, trunk...). */
  part: number
}

const HIT: Hit = { t: Infinity, nx: 0, ny: 0, nz: 1, z: 0, part: 0 }

/** Ray vs axis-aligned box [x0,x1]×[y0,y1]×[z0,z1] (local frame). Updates `hit` if nearer. */
function slab(
  o: Vec3Like,
  d: Vec3Like,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  part: number,
  hit: Hit,
): void {
  let tn = -Infinity
  let tf = Infinity
  let axis = 2
  let sign = 1
  for (let k = 0; k < 3; k += 1) {
    const ok = o[k]!
    const dk = d[k]!
    const lo = k === 0 ? x0 : k === 1 ? y0 : z0
    const hi = k === 0 ? x1 : k === 1 ? y1 : z1
    if (Math.abs(dk) < 1e-9) {
      if (ok < lo || ok > hi) return
      continue
    }
    let ta = (lo - ok) / dk
    let tb = (hi - ok) / dk
    let s = -1
    if (ta > tb) {
      ;[ta, tb] = [tb, ta]
      s = 1
    }
    if (ta > tn) {
      tn = ta
      axis = k
      sign = s
    }
    tf = Math.min(tf, tb)
    if (tn > tf) return
  }
  if (tn <= 0 || tn >= hit.t) return
  hit.t = tn
  hit.nx = axis === 0 ? sign : 0
  hit.ny = axis === 1 ? sign : 0
  hit.nz = axis === 2 ? sign : 0
  hit.z = o[2]! + tn * d[2]!
  hit.part = part
}

/** Ray vs vertical cylinder of radius r between z0 and z1, with its top cap. */
function cylinder(o: Vec3Like, d: Vec3Like, r: number, z0: number, z1: number, part: number, hit: Hit): void {
  const a = d[0]! * d[0]! + d[1]! * d[1]!
  if (a > 1e-12) {
    const b = 2 * (o[0]! * d[0]! + o[1]! * d[1]!)
    const c = o[0]! * o[0]! + o[1]! * o[1]! - r * r
    const disc = b * b - 4 * a * c
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a)
      const z = o[2]! + t * d[2]!
      if (t > 0 && t < hit.t && z >= z0 && z <= z1) {
        hit.t = t
        hit.nx = (o[0]! + t * d[0]!) / r
        hit.ny = (o[1]! + t * d[1]!) / r
        hit.nz = 0
        hit.z = z
        hit.part = part
      }
    }
  }
  if (d[2]! < 0) {
    const t = (z1 - o[2]!) / d[2]!
    const px = o[0]! + t * d[0]!
    const py = o[1]! + t * d[1]!
    if (t > 0 && t < hit.t && px * px + py * py <= r * r) {
      hit.t = t
      hit.nx = 0
      hit.ny = 0
      hit.nz = 1
      hit.z = z1
      hit.part = part + 10 // top cap marker
    }
  }
}

type Vec3Like = ArrayLike<number>

/** Ray vs sphere at (0, 0, cz) of radius r. */
function sphere(o: Vec3Like, d: Vec3Like, cz: number, r: number, part: number, hit: Hit): void {
  const ox = o[0]!
  const oy = o[1]!
  const oz = o[2]! - cz
  const a = d[0]! * d[0]! + d[1]! * d[1]! + d[2]! * d[2]!
  const b = 2 * (ox * d[0]! + oy * d[1]! + oz * d[2]!)
  const c = ox * ox + oy * oy + oz * oz - r * r
  const disc = b * b - 4 * a * c
  if (disc < 0) return
  const t = (-b - Math.sqrt(disc)) / (2 * a)
  if (t <= 0 || t >= hit.t) return
  hit.t = t
  hit.nx = (ox + t * d[0]!) / r
  hit.ny = (oy + t * d[1]!) / r
  hit.nz = (oz + t * d[2]!) / r
  hit.z = cz + oz + t * d[2]!
  hit.part = part
}

/** Nearest hit of a ray with a drawable; reuses one Hit record (read it before the next call). */
function intersect(dr: Drawable, o: Vec3Like, d: Vec3Like): Hit {
  const hit = HIT
  hit.t = Infinity
  const { hx, hy, h } = dr.e
  switch (dr.style) {
    case 'car':
      slab(o, d, -hx, hx, -hy, hy, 0.25, h * 0.58, 0, hit)
      slab(o, d, -hx * 0.86, hx * 0.86, -hy * 0.5, hy * 0.3, h * 0.58, h, 1, hit)
      break
    case 'person':
      cylinder(o, d, hx * 0.8, 0, h, 0, hit)
      break
    case 'tree':
      cylinder(o, d, 0.25, 0, h * 0.5, 1, hit)
      sphere(o, d, h - hx, hx, 0, hit)
      break
    case 'pole':
      slab(o, d, -hx, hx, -hy, hy, 0, h, 0, hit)
      slab(o, d, -0.3, 0.3, -0.9, 0.3, h - 0.25, h, 1, hit)
      break
    default:
      slab(o, d, -hx, hx, -hy, hy, 0, h, 0, hit)
  }
  return hit
}

/** Surface colour of a hit, before fog. */
function surface(dr: Drawable, hit: Hit, lx: number, ly: number): Rgb {
  const shade = lambert(hit.nx, hit.ny, hit.nz)
  const tint = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k]
  switch (dr.style) {
    case 'car':
      // Cabin sides are glass; roofs and the body take the paint colour.
      return hit.part === 1 && hit.nz === 0 ? tint([42, 50, 60], 0.6 + 0.4 * shade) : tint(dr.color, shade)
    case 'person': {
      const c: Rgb = hit.z > dr.e.h - 0.28 ? [196, 156, 128] : hit.z > 0.85 ? dr.color : [44, 48, 60]
      return tint(c, shade)
    }
    case 'tree': {
      if (hit.part === 1 || hit.part === 11) return tint([92, 68, 44], shade)
      const leaf = 0.75 + 0.35 * hash2(Math.floor(lx * 1.5) + dr.seed, Math.floor(ly * 1.5 + hit.z * 1.5))
      return tint(dr.color, shade * leaf)
    }
    case 'pole':
      return hit.part === 1 ? tint([235, 235, 210], 1) : tint(dr.color, shade)
    default:
      return tint(dr.color, shade)
  }
}

/* --------------------------------------- the frame --------------------------------------- */

interface Frame {
  readonly w: number
  readonly h: number
  readonly cam: Camera
  readonly dirs: Float32Array
  readonly lens: Float32Array
  readonly depth: Float32Array
  readonly ground: Uint8Array
  readonly rgb: Float32Array
  readonly heat: Float32Array
}

const fogOf = (distM: number): number => 1 - Math.exp(-distM / FOG_M)

function put(f: Frame, i: number, c: Rgb, heat: number, t: number, alpha = 1): void {
  const fog = fogOf(t * f.lens[i]!) * 0.9
  for (let k = 0; k < 3; k += 1) {
    const v = c[k]! * (1 - fog) + HAZE[k]! * fog
    f.rgb[i * 3 + k] = f.rgb[i * 3 + k]! * (1 - alpha) + v * alpha
  }
  const ht = heat * (1 - fog) + 0.12 * fog
  f.heat[i] = alpha >= 1 ? ht : Math.max(f.heat[i]!, ht * alpha + f.heat[i]! * (1 - alpha))
}

function drawBackground(f: Frame, scene: SceneKind): void {
  const pz = f.cam.position.z
  const pixelAngle = (2 * f.cam.tanH) / f.w
  const out = new Float64Array(3)
  for (let y = 0; y < f.h; y += 1) {
    for (let x = 0; x < f.w; x += 1) {
      const i = y * f.w + x
      const d = rayDir(f.cam, (x + 0.5) / f.w, (y + 0.5) / f.h)
      const len = Math.hypot(d[0], d[1], d[2])
      f.dirs[i * 3] = d[0]
      f.dirs[i * 3 + 1] = d[1]
      f.dirs[i * 3 + 2] = d[2]
      f.lens[i] = len
      const t = d[2] < -1e-6 ? -pz / d[2] : Infinity
      if (t * len > FAR_M) {
        const e = Math.max(0, d[2] / len)
        const k = Math.min(1, e * 3)
        f.rgb[i * 3] = HAZE[0] * (1 - k) + ZENITH[0] * k
        f.rgb[i * 3 + 1] = HAZE[1] * (1 - k) + ZENITH[1] * k
        f.rgb[i * 3 + 2] = HAZE[2] * (1 - k) + ZENITH[2] * k
        f.heat[i] = 0.04
        f.depth[i] = Infinity
        continue
      }
      const wx = f.cam.position.x + t * d[0]
      const wy = f.cam.position.y + t * d[1]
      const grazing = Math.max(0.06, -d[2] / len)
      const heat = groundAt(scene, wx, wy, Math.min(4, (t * len * pixelAngle) / grazing), out)
      f.depth[i] = t
      f.ground[i] = 1
      put(f, i, [out[0]!, out[1]!, out[2]!], heat, t)
    }
  }
}

function pixelRect(f: Frame, sb: { x0: number; y0: number; x1: number; y1: number }) {
  return {
    x0: Math.max(0, Math.floor(sb.x0 * f.w) - 1),
    x1: Math.min(f.w - 1, Math.ceil(sb.x1 * f.w) + 1),
    y0: Math.max(0, Math.floor(sb.y0 * f.h) - 1),
    y1: Math.min(f.h - 1, Math.ceil(sb.y1 * f.h) + 1),
  }
}

const RAY_O = new Float64Array(3)
const RAY_D = new Float64Array(3)

/** Ray origin and direction for pixel i in a drawable's own frame (shared buffers, no allocation). */
function localRay(
  f: Frame,
  dr: Drawable,
  i: number,
  cosH: number,
  sinH: number,
): readonly [Float64Array, Float64Array] {
  const ox = f.cam.position.x - dr.x
  const oy = f.cam.position.y - dr.y
  const dx = f.dirs[i * 3]!
  const dy = f.dirs[i * 3 + 1]!
  RAY_O[0] = ox * cosH - oy * sinH
  RAY_O[1] = ox * sinH + oy * cosH
  RAY_O[2] = f.cam.position.z
  RAY_D[0] = dx * cosH - dy * sinH
  RAY_D[1] = dx * sinH + dy * cosH
  RAY_D[2] = f.dirs[i * 3 + 2]!
  return [RAY_O, RAY_D]
}

const casting = (dr: Drawable): boolean => dr.style !== 'decal' && dr.style !== 'plume'

function inFootprint(dr: Drawable, lx: number, ly: number, z: number): boolean {
  const { hx, hy, h } = dr.e
  switch (dr.style) {
    case 'person':
      return lx * lx + ly * ly < hx * hx * 0.64
    case 'tree':
      return z > h - 2 * hx ? lx * lx + ly * ly < hx * hx * (1 - ((z - (h - hx)) / hx) ** 2) : lx * lx + ly * ly < 0.06
    default:
      return Math.abs(lx) < hx && Math.abs(ly) < hy
  }
}

function drawShadow(f: Frame, dr: Drawable): void {
  const h = dr.e.h
  const ex: Extents = {
    hx: dr.e.hx + Math.abs(SHADOW_X * h) / 2 + dr.e.hy,
    hy: dr.e.hy + Math.abs(SHADOW_Y * h) / 2 + dr.e.hx,
    h: 0.01,
  }
  const sb = screenBox(f.cam, dr.x + (SHADOW_X * h) / 2, dr.y + (SHADOW_Y * h) / 2, 0, ex)
  if (!sb) return
  const r = pixelRect(f, sb)
  const c = Math.cos(dr.headingRad)
  const s = Math.sin(dr.headingRad)
  for (let y = r.y0; y <= r.y1; y += 1) {
    for (let x = r.x0; x <= r.x1; x += 1) {
      const i = y * f.w + x
      if (!f.ground[i]) continue
      const t = f.depth[i]!
      const gx = f.cam.position.x + t * f.dirs[i * 3]! - dr.x
      const gy = f.cam.position.y + t * f.dirs[i * 3 + 1]! - dr.y
      for (let k = 1; k <= 4; k += 1) {
        const z = (h * k) / 4
        const px = gx - SHADOW_X * z
        const py = gy - SHADOW_Y * z
        if (inFootprint(dr, px * c - py * s, px * s + py * c, z)) {
          f.rgb[i * 3] = f.rgb[i * 3]! * 0.58
          f.rgb[i * 3 + 1] = f.rgb[i * 3 + 1]! * 0.6
          f.rgb[i * 3 + 2] = f.rgb[i * 3 + 2]! * 0.66
          f.heat[i] = f.heat[i]! * 0.85
          f.ground[i] = 2 // shadowed once is enough
          break
        }
      }
    }
  }
}

function drawSolid(f: Frame, dr: Drawable, r: ReturnType<typeof pixelRect>): void {
  const cosH = Math.cos(dr.headingRad)
  const sinH = Math.sin(dr.headingRad)
  let drawn = false
  for (let y = r.y0; y <= r.y1; y += 1) {
    for (let x = r.x0; x <= r.x1; x += 1) {
      const i = y * f.w + x
      const [o, d] = localRay(f, dr, i, cosH, sinH)
      const hit = intersect(dr, o, d)
      if (hit.t >= f.depth[i]!) continue
      f.depth[i] = hit.t
      f.ground[i] = 0
      drawn = true
      put(f, i, surface(dr, hit, o[0]! + hit.t * d[0]!, o[1]! + hit.t * d[1]!), dr.heat, hit.t)
    }
  }
  if (!drawn) splat(f, dr)
}

/**
 * A thing narrower than a pixel can fall between pixel centres. A real sensor still
 * integrates it into one pixel, so paint the pixel under its centre.
 */
function splat(f: Frame, dr: Drawable): void {
  const p = project(f.cam, dr.x, dr.y, dr.e.h / 2)
  if (!p) return
  const x = Math.floor(p[0] * f.w)
  const y = Math.floor(p[1] * f.h)
  if (x < 0 || y < 0 || x >= f.w || y >= f.h) return
  const i = y * f.w + x
  const t = Math.hypot(dr.x - f.cam.position.x, dr.y - f.cam.position.y, dr.e.h / 2 - f.cam.position.z) / f.lens[i]!
  if (t >= f.depth[i]!) return
  f.depth[i] = t
  f.ground[i] = 0
  const shade = lambert(0, 0, 1)
  put(f, i, [dr.color[0] * shade, dr.color[1] * shade, dr.color[2] * shade], dr.heat, t)
}

function drawDecal(f: Frame, dr: Drawable, r: ReturnType<typeof pixelRect>, timeS: number): void {
  const cosH = Math.cos(dr.headingRad)
  const sinH = Math.sin(dr.headingRad)
  for (let y = r.y0; y <= r.y1; y += 1) {
    for (let x = r.x0; x <= r.x1; x += 1) {
      const i = y * f.w + x
      if (!f.ground[i]) continue
      const [o, d] = localRay(f, dr, i, cosH, sinH)
      const t = f.depth[i]!
      const cv = coverage(dr.kind, o[0]! + t * d[0]!, o[1]! + t * d[1]!, dr.sizeM, timeS, dr.seed)
      if (cv > 0) put(f, i, dr.color, dr.heat, t, cv)
    }
  }
}

const PLUME_SAMPLES = 8

/** Smoke and flame as a soft column: density sampled along the ray at several heights. */
function drawPlume(f: Frame, dr: Drawable, r: ReturnType<typeof pixelRect>, timeS: number): void {
  const fire = dr.kind === 'fire'
  const { hx, h } = dr.e
  for (let y = r.y0; y <= r.y1; y += 1) {
    for (let x = r.x0; x <= r.x1; x += 1) {
      const i = y * f.w + x
      const [o, d] = localRay(f, dr, i, 1, 0)
      if (Math.abs(d[2]!) < 1e-4) continue
      let transmit = 1
      let tNear = Infinity
      for (let k = 0; k < PLUME_SAMPLES; k += 1) {
        const z = ((k + 0.5) / PLUME_SAMPLES) * h
        const t = (z - o[2]!) / d[2]!
        if (t <= 0 || t >= f.depth[i]!) continue
        const px = o[0]! + t * d[0]!
        const py = o[1]! + t * d[1]!
        const rz = fire ? hx * (1 - 0.75 * (z / h)) : hx * (0.45 + 0.9 * (z / h))
        const swirl = 0.18 * Math.sin(px * 0.9 + timeS * 0.8 + dr.seed + z) * Math.cos(py * 0.8 - timeS * 0.6)
        const dens = Math.max(0, 1 - Math.hypot(px, py) / rz + swirl) * (fire ? 0.6 : 0.75 * (1 - 0.4 * (z / h)))
        transmit *= 1 - Math.min(1, dens)
        tNear = Math.min(tNear, t)
      }
      const alpha = 1 - transmit
      if (alpha < 0.02) continue
      const flick = fire ? 0.85 + 0.15 * Math.sin(timeS * 11 + dr.seed + x * 0.3) : 1
      const c: Rgb = fire ? [255 * flick, 150 + 80 * alpha * flick, 40] : [104, 104, 110]
      put(f, i, c, fire ? 1 : 0.42, tNear, Math.min(1, alpha))
    }
  }
}

/** Thermal camera look: brightness = temperature, a little sensor noise. */
function toWhiteHot(f: Frame, t: number): void {
  for (let i = 0; i < f.heat.length; i += 1) {
    const noise = (hash2(i, Math.floor(t * 10)) - 0.5) * 10
    const v = 30 + f.heat[i]! * 225 + noise
    f.rgb[i * 3] = v
    f.rgb[i * 3 + 1] = v
    f.rgb[i * 3 + 2] = v + 8
  }
}

/** Shadows of distant things are a pixel or two: not worth the pass. */
const SHADOW_RANGE_M = 90
/** Things under this many pixels across are lost in haze anyway. */
const MIN_DRAW_PX = 1.2

const bigEnough = (f: Frame, sb: { x0: number; y0: number; x1: number; y1: number }): boolean =>
  (sb.x1 - sb.x0) * f.w >= MIN_DRAW_PX || (sb.y1 - sb.y0) * f.h >= MIN_DRAW_PX

const propCache = new Map<SceneKind, readonly Prop[]>()
const propsFor = (scene: SceneKind): readonly Prop[] => {
  const cached = propCache.get(scene)
  if (cached) return cached
  const made = createProps(scene)
  propCache.set(scene, made)
  return made
}

/**
 * Renders what the drone's gimbal camera sees, as packed RGB. Uses the same camera model as
 * the AI sensor, so every detection box encloses the object drawn for it, at any tilt.
 */
export function renderFrame(cs: CameraScene, width: number, height: number): Uint8Array {
  const scene = cs.scene ?? 'terrain'
  const n = width * height
  const f: Frame = {
    w: width,
    h: height,
    cam: createCamera(cs.position, cs.headingRad, cs.gimbal),
    dirs: new Float32Array(n * 3),
    lens: new Float32Array(n),
    depth: new Float32Array(n),
    ground: new Uint8Array(n),
    rgb: new Float32Array(n * 3),
    heat: new Float32Array(n),
  }
  drawBackground(f, scene)

  // Scenery gives way where an anomaly is (e.g. no parked car under a "vehicle in fire lane").
  const clear = (p: Prop): boolean =>
    !cs.objects.some(
      (o) => Math.abs(o.position.x - p.x) < 3.5 + p.extents.hx && Math.abs(o.position.y - p.y) < 3.5 + p.extents.hy,
    )
  const all = [...(cs.props ?? propsFor(scene)).filter(clear).map(fromProp), ...cs.objects.map(fromObject)]
  const visible = all
    .map((dr) => ({ dr, sb: screenBox(f.cam, dr.x, dr.y, dr.headingRad, dr.e) }))
    .filter((v): v is { dr: Drawable; sb: NonNullable<typeof v.sb> } => v.sb !== null && bigEnough(f, v.sb))
    .sort((a, b) => b.sb.rangeM - a.sb.rangeM)

  visible.filter((v) => casting(v.dr) && v.sb.rangeM < SHADOW_RANGE_M).forEach((v) => drawShadow(f, v.dr))
  visible.filter((v) => v.dr.style === 'decal').forEach((v) => drawDecal(f, v.dr, pixelRect(f, v.sb), cs.timeS))
  visible.filter((v) => casting(v.dr)).forEach((v) => drawSolid(f, v.dr, pixelRect(f, v.sb)))
  visible.filter((v) => v.dr.style === 'plume').forEach((v) => drawPlume(f, v.dr, pixelRect(f, v.sb), cs.timeS))

  if (cs.mode === 'thermal') toWhiteHot(f, cs.timeS)
  const out = new Uint8Array(n * 3)
  for (let k = 0; k < out.length; k += 1) out[k] = Math.max(0, Math.min(255, f.rgb[k]!))
  return out
}
