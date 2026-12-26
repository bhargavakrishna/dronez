import type { Extents } from '../perception/camera'

/**
 * The static setting a site's cameras look at. Ground is procedural (computed per point,
 * no textures); props are fixed 3D things (parked cars, buildings, poles, trees) that are
 * scenery, not anomalies: the AI is not asked to find them.
 */
export const SCENE_KINDS = ['terrain', 'parking', 'yard', 'solar'] as const
export type SceneKind = (typeof SCENE_KINDS)[number]

export type PropStyle = 'box' | 'car' | 'tree' | 'pole'

export interface Prop {
  readonly id: string
  readonly style: PropStyle
  readonly x: number
  readonly y: number
  readonly headingRad: number
  readonly extents: Extents
  readonly color: readonly [number, number, number]
  /** Thermal brightness, 0..1. */
  readonly heat: number
}

export const hash2 = (a: number, b: number): number => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43_758.5453
  return s - Math.floor(s)
}

/* --------------------------------- parking lot layout --------------------------------- */

export const PARKING = {
  halfSizeM: 200,
  bayWidthM: 2.7,
  bayDepthM: 5.2,
  aisleM: 7.6,
  lineHalfM: 0.07,
  occupancy: 0.68,
  poleEveryBays: 10,
} as const

const BLOCK_M = PARKING.bayDepthM * 2 + PARKING.aisleM
/** The lot spans whole rows of bays, so painted bays and parked cars always line up. */
const LOT_BLOCKS = Math.floor(PARKING.halfSizeM / BLOCK_M)
const LOT_BAYS = Math.floor(PARKING.halfSizeM / PARKING.bayWidthM)
const inLot = (wx: number, wy: number): boolean =>
  Math.abs(wx) <= LOT_BAYS * PARKING.bayWidthM && wy >= -LOT_BLOCKS * BLOCK_M && wy < LOT_BLOCKS * BLOCK_M
const mod = (v: number, m: number): number => ((v % m) + m) % m

/** Draws a painted line with its coverage reduced when a pixel is wider than the line (anti-aliasing). */
const lineCover = (distM: number, halfM: number, pixelM: number): number => {
  const half = Math.max(halfM, pixelM / 2)
  return distM < half ? Math.min(1, (2 * halfM) / Math.max(pixelM, 1e-6)) : 0
}

const set = (out: Float64Array, r: number, g: number, b: number): void => {
  out[0] = r
  out[1] = g
  out[2] = b
}

const mix = (out: Float64Array, r: number, g: number, b: number, a: number): void => {
  if (a <= 0) return
  out[0] = out[0]! * (1 - a) + r * a
  out[1] = out[1]! * (1 - a) + g * a
  out[2] = out[2]! * (1 - a) + b * a
}

const GRID_M = 10
const ROAD_M = 100
const ROAD_HALF_WIDTH_M = 3

function grass(wx: number, wy: number, grain: number, out: Float64Array): number {
  const n = hash2(Math.floor(wx / GRID_M), Math.floor(wy / GRID_M))
  set(out, 70 + n * 50 + grain, 92 + n * 55 + grain, 50 + n * 25 + grain)
  return 0.1 + n * 0.08
}

function terrain(wx: number, wy: number, grain: number, out: Float64Array): number {
  const mx = mod(wx, ROAD_M)
  const my = mod(wy, ROAD_M)
  if (Math.min(mx, ROAD_M - mx) < ROAD_HALF_WIDTH_M || Math.min(my, ROAD_M - my) < ROAD_HALF_WIDTH_M) {
    set(out, 96 + grain, 98 + grain, 100 + grain)
    return 0.34
  }
  return grass(wx, wy, grain, out)
}

function parking(wx: number, wy: number, grain: number, px: number, out: Float64Array): number {
  if (!inLot(wx, wy)) return terrain(wx, wy, grain, out)
  const patch = hash2(Math.floor(wx / 6), Math.floor(wy / 6)) * 10
  set(out, 62 + grain + patch, 64 + grain + patch, 68 + grain + patch)
  const by = mod(wy, BLOCK_M)
  const block = Math.floor(wy / BLOCK_M)
  const inBays = by < PARKING.bayDepthM * 2
  if (inBays) {
    const bx = mod(wx, PARKING.bayWidthM)
    const sep = lineCover(Math.min(bx, PARKING.bayWidthM - bx), PARKING.lineHalfM, px)
    const ends = lineCover(Math.min(by, Math.abs(by - PARKING.bayDepthM * 2)), PARKING.lineHalfM, px)
    const mid = lineCover(Math.abs(by - PARKING.bayDepthM), PARKING.lineHalfM, px)
    mix(out, 225, 225, 220, Math.max(sep, ends, mid))
  } else if (mod(block, 4) === 0) {
    // Fire lane: yellow edge lines and hatching, where vehicles must not stop.
    const ay = by - PARKING.bayDepthM * 2
    const edge = lineCover(Math.min(ay, PARKING.aisleM - ay) - 0.3, 0.08, px)
    const hatch = mod(wx + ay, 3) < 0.25 && ay > 0.6 && ay < PARKING.aisleM - 0.6 ? 0.55 : 0
    mix(out, 230, 190, 40, Math.max(edge, hatch * Math.min(1, 0.25 / Math.max(px, 0.25))))
  }
  return 0.3
}

function yard(wx: number, wy: number, grain: number, px: number, out: Float64Array): number {
  if (Math.hypot(wx, wy) > 190) return terrain(wx, wy, grain, out)
  const slab = hash2(Math.floor(wx / 8), Math.floor(wy / 8)) * 12
  set(out, 150 + grain + slab, 148 + grain + slab, 140 + grain + slab)
  const joint = Math.min(mod(wx, 8), 8 - mod(wx, 8), mod(wy, 8), 8 - mod(wy, 8))
  mix(out, 110, 108, 102, lineCover(joint, 0.03, px) * 0.6)
  const lane = lineCover(Math.abs(mod(wy, 40) - 20), 0.08, px)
  mix(out, 235, 195, 40, lane)
  return 0.28
}

function solar(wx: number, wy: number, grain: number, out: Float64Array): number {
  const t = grass(wx, wy, grain, out)
  mix(out, 150, 135, 95, 0.35) // dry ground between rows
  return t + 0.04
}

/**
 * Ground colour at a world point into `out` (RGB 0..255); returns thermal brightness.
 * `pixelM` is the ground size of one pixel there, used to anti-alias fine paint.
 */
export function groundAt(kind: SceneKind, wx: number, wy: number, pixelM: number, out: Float64Array): number {
  const grain = (hash2(Math.floor(wx * 3), Math.floor(wy * 3)) * 18 - 9) * Math.max(0, 1 - pixelM / 0.5)
  switch (kind) {
    case 'parking':
      return parking(wx, wy, grain, pixelM, out)
    case 'yard':
      return yard(wx, wy, grain, pixelM, out)
    case 'solar':
      return solar(wx, wy, grain, out)
    default:
      return terrain(wx, wy, grain, out)
  }
}

/* ------------------------------------------ props ------------------------------------------ */

const CAR_COLORS: readonly (readonly [number, number, number])[] = [
  [232, 232, 230],
  [180, 184, 190],
  [40, 42, 46],
  [150, 30, 32],
  [36, 70, 140],
  [110, 112, 116],
  [214, 214, 210],
]

function parkingProps(): Prop[] {
  const props: Prop[] = []
  const n = LOT_BAYS
  const blocks = LOT_BLOCKS
  for (let b = -blocks; b < blocks; b += 1) {
    for (let row = 0; row < 2; row += 1) {
      const cy = b * BLOCK_M + PARKING.bayDepthM * (row + 0.5)
      for (let i = -n; i < n; i += 1) {
        const cx = (i + 0.5) * PARKING.bayWidthM
        if (hash2(i * 3 + row, b * 7) < PARKING.occupancy) {
          const c = CAR_COLORS[Math.floor(hash2(i, b * 13 + row) * CAR_COLORS.length)]!
          const jitter = (hash2(i + 5, b) - 0.5) * 0.12
          props.push({
            id: `car-${b}-${row}-${i}`,
            style: 'car',
            x: cx + (hash2(i, b + 3) - 0.5) * 0.3,
            y: cy + (row === 0 ? 0.2 : -0.2),
            headingRad: (row === 0 ? Math.PI : 0) + jitter,
            extents: { hx: 0.9, hy: 2.2, h: 1.45 },
            color: c,
            heat: hash2(i + 9, b * 3 + row) < 0.1 ? 0.55 : 0.32, // a few just parked: warm engines
          })
        }
        if (row === 0 && i % PARKING.poleEveryBays === 0) {
          props.push({
            id: `pole-${b}-${i}`,
            style: 'pole',
            x: i * PARKING.bayWidthM,
            y: b * BLOCK_M + PARKING.bayDepthM,
            headingRad: 0,
            extents: { hx: 0.12, hy: 0.12, h: 8 },
            color: [150, 152, 156],
            heat: 0.3,
          })
        }
      }
    }
  }
  return props
}

function yardProps(): Prop[] {
  const buildings: Prop[] = [
    [-70, 40, 0],
    [75, 30, 0],
    [-60, -70, Math.PI / 2],
    [60, -80, 0],
  ].map(([x, y, h], i) => ({
    id: `bldg-${i}`,
    style: 'box' as const,
    x: x!,
    y: y!,
    headingRad: h!,
    extents: { hx: 28, hy: 14, h: 10 },
    color: [176, 180, 186] as const,
    heat: 0.36,
  }))
  const containers: Prop[] = Array.from({ length: 24 }, (_, i) => ({
    id: `cont-${i}`,
    style: 'box' as const,
    x: 10 + (i % 6) * 3,
    y: -30 + Math.floor(i / 6) * 7,
    headingRad: 0,
    extents: { hx: 1.2, hy: 3, h: 2.6 },
    color: (
      [
        [170, 60, 40],
        [40, 90, 150],
        [60, 120, 70],
        [190, 150, 50],
      ] as const
    )[i % 4]!,
    heat: 0.33,
  }))
  const trucks: Prop[] = [-90, -78, -66, -54].map((x, i) => ({
    id: `truck-${i}`,
    style: 'car' as const,
    x,
    y: 22,
    headingRad: 0,
    extents: { hx: 1.25, hy: 6, h: 3.4 },
    color: [225, 225, 222] as const,
    heat: 0.4,
  }))
  return [...buildings, ...containers, ...trucks]
}

function solarProps(): Prop[] {
  const props: Prop[] = []
  for (let r = -30; r <= 30; r += 1) {
    for (let s = -9; s <= 9; s += 1) {
      props.push({
        id: `pv-${r}-${s}`,
        style: 'box',
        x: s * 21,
        y: r * 6.5,
        headingRad: 0,
        extents: { hx: 10, hy: 1.1, h: 1.3 },
        color: [32, 52, 104],
        heat: 0.45,
      })
    }
  }
  return props
}

function terrainProps(): Prop[] {
  const props: Prop[] = []
  for (let gx = -40; gx < 40; gx += 1) {
    for (let gy = -40; gy < 40; gy += 1) {
      if (hash2(gx * 1.7, gy * 2.3) > 0.22) continue
      const x = gx * 12 + hash2(gx, gy) * 10
      const y = gy * 12 + hash2(gy, gx) * 10
      if (Math.min(mod(x, ROAD_M), ROAD_M - mod(x, ROAD_M), mod(y, ROAD_M), ROAD_M - mod(y, ROAD_M)) < 6) continue
      const r = 1.6 + hash2(gx + 2, gy) * 1.6
      props.push({
        id: `tree-${gx}-${gy}`,
        style: 'tree',
        x,
        y,
        headingRad: 0,
        extents: { hx: r, hy: r, h: 4 + r * 1.8 },
        color: [46 + hash2(gx, gy + 9) * 30, 82 + hash2(gx, gy + 4) * 30, 38],
        heat: 0.18,
      })
    }
  }
  return props
}

export function createProps(kind: SceneKind): readonly Prop[] {
  switch (kind) {
    case 'parking':
      return parkingProps()
    case 'yard':
      return yardProps()
    case 'solar':
      return solarProps()
    default:
      return terrainProps()
  }
}
