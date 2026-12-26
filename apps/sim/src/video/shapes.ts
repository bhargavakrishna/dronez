/**
 * How each anomaly looks to a camera. Chosen from keywords in the free-form label, so any
 * label renders as something plausible; unknown labels fall back to a generic marker.
 */
export type ShapeKind =
  | 'person'
  | 'vehicle'
  | 'smoke'
  | 'fire'
  | 'crack'
  | 'opening'
  | 'box'
  | 'panel'
  | 'vegetation'
  | 'stain'
  | 'animal'
  | 'device'
  | 'generic'

export interface ShapeStyle {
  readonly kind: ShapeKind
  /** RGB in the visible camera. */
  readonly color: readonly [number, number, number]
  /** 0 = ambient, 1 = hottest thing in view (thermal camera brightness). */
  readonly heat: number
}

const RULES: readonly (readonly [RegExp, ShapeStyle])[] = [
  [/smoke|plume|steam|dust/i, { kind: 'smoke', color: [104, 104, 110], heat: 0.45 }],
  [/fire(?! ?(lane|exit|door|escape))|heat|hot ?spot|overheat|campfire|flame|thermal/i, { kind: 'fire', color: [255, 140, 30], heat: 1 }],
  [/person|intruder|loiter|hiker|human|people|worker/i, { kind: 'person', color: [40, 36, 34], heat: 0.85 }],
  [/livestock|animal|cattle|dog|deer/i, { kind: 'animal', color: [120, 84, 52], heat: 0.75 }],
  [/forklift|digger|loader/i, { kind: 'vehicle', color: [236, 160, 30], heat: 0.65 }],
  [/vehicle|car|truck|wreck|van|bike/i, { kind: 'vehicle', color: [220, 222, 226], heat: 0.6 }],
  [/crack|breach|fracture|damage/i, { kind: 'crack', color: [25, 25, 25], heat: 0.15 }],
  [/door|gate|hatch|opening/i, { kind: 'opening', color: [20, 22, 26], heat: 0.3 }],
  [/pallet|package|debris|box|crate|parcel/i, { kind: 'box', color: [150, 108, 60], heat: 0.2 }],
  [/panel|solar|module|inverter/i, { kind: 'panel', color: [30, 50, 110], heat: 0.35 }],
  [/oil|spill|stain|leak|puddle/i, { kind: 'stain', color: [28, 26, 30], heat: 0.2 }],
  [/vegetation|soiling|crop|weed|overgrowth|disease/i, { kind: 'vegetation', color: [70, 110, 40], heat: 0.25 }],
  [/rf|signal|emitter|phone|drone|mirror/i, { kind: 'device', color: [235, 235, 240], heat: 0.5 }],
]

import type { Extents } from '../perception/camera'

/** How a shape is drawn in 3D. */
export type Volume = 'solid' | 'person' | 'plume' | 'decal'

export const VOLUME: Readonly<Record<ShapeKind, Volume>> = {
  person: 'person',
  vehicle: 'solid',
  box: 'solid',
  device: 'solid',
  panel: 'solid',
  animal: 'solid',
  generic: 'solid',
  smoke: 'plume',
  fire: 'plume',
  crack: 'decal',
  opening: 'decal',
  vegetation: 'decal',
  stain: 'decal',
}

/** Physical size of a shape: what the AI box must enclose and what oblique views show. */
export function extentsFor(kind: ShapeKind, sizeM: number): Extents {
  switch (kind) {
    case 'person':
      return { hx: 0.3, hy: 0.3, h: 1.75 }
    case 'animal':
      return { hx: 0.35, hy: 0.9, h: 1.3 }
    case 'vehicle':
      return { hx: Math.min(1.2, Math.max(0.9, sizeM * 0.2)), hy: Math.max(2.1, sizeM / 2), h: 1.5 }
    case 'box':
      return {
        hx: Math.max(0.3, sizeM / 2),
        hy: Math.max(0.3, sizeM / 2),
        h: Math.min(1.2, Math.max(0.25, sizeM * 0.35)),
      }
    case 'device':
      return { hx: 0.3, hy: 0.3, h: 0.4 }
    case 'panel':
      return { hx: sizeM / 2, hy: sizeM / 4, h: 0.6 }
    case 'smoke':
      return { hx: sizeM / 2, hy: sizeM / 2, h: Math.max(4, sizeM * 1.2) }
    case 'fire':
      return { hx: Math.max(0.8, sizeM / 3), hy: Math.max(0.8, sizeM / 3), h: Math.max(1.2, sizeM * 0.6) }
    case 'generic':
      return { hx: Math.max(0.5, sizeM / 2), hy: Math.max(0.5, sizeM / 2), h: Math.max(0.5, sizeM / 2) }
    default:
      return { hx: sizeM / 2, hy: sizeM / 2, h: 0.05 }
  }
}

const GENERIC: ShapeStyle = { kind: 'generic', color: [230, 60, 200], heat: 0.5 }

export function shapeFor(label: string): ShapeStyle {
  return RULES.find(([re]) => re.test(label))?.[1] ?? GENERIC
}

/**
 * Coverage (0..1) of a shape at a point given in the object's own frame (metres, +y = forward).
 * `t` animates smoke/fire; `seed` varies per object so two instances don't look identical.
 */
export function coverage(kind: ShapeKind, x: number, y: number, sizeM: number, t: number, seed: number): number {
  const r = Math.hypot(x, y)
  switch (kind) {
    case 'person':
      return r < 0.45 ? 1 : 0
    case 'animal':
      return (x / 0.5) ** 2 + (y / 1) ** 2 < 1 ? 1 : 0
    case 'vehicle': {
      const hw = Math.min(1.2, sizeM * 0.2)
      const hl = Math.max(1.4, sizeM / 2)
      return Math.abs(x) < hw && Math.abs(y) < hl ? 1 : 0
    }
    case 'box':
    case 'device': {
      const h = Math.max(0.3, sizeM / 2)
      return Math.abs(x) < h && Math.abs(y) < h ? 1 : 0
    }
    case 'opening':
    case 'panel':
      return Math.abs(x) < sizeM / 2 && Math.abs(y) < sizeM / 4 ? 1 : 0
    case 'crack': {
      const wiggle = Math.sin(y * 3.1 + seed) * 0.25
      return Math.abs(y) < sizeM / 2 && Math.abs(x - wiggle) < 0.12 ? 1 : 0
    }
    case 'smoke': {
      const R = sizeM / 2
      const swirl = 0.15 * Math.sin(x * 0.9 + t * 0.7 + seed) * Math.cos(y * 0.8 - t * 0.5)
      return Math.max(0, 1 - r / R + swirl) * 0.8
    }
    case 'fire': {
      const R = Math.max(0.8, sizeM / 3)
      const flicker = 0.1 * Math.sin(t * 9 + seed + x * 4)
      return Math.max(0, Math.min(1, 1.3 - r / R + flicker))
    }
    case 'stain': {
      const R = sizeM / 2
      const blob = 0.3 * Math.sin(x * 2.1 + seed) * Math.cos(y * 1.7 - seed)
      return r < R * (0.7 + blob) ? 0.85 : 0
    }
    case 'vegetation': {
      const R = sizeM / 2
      const blob = 0.25 * Math.sin(x * 1.3 + seed) * Math.sin(y * 1.1 - seed)
      return r < R * (0.85 + blob) ? 0.75 : 0
    }
    default:
      return r < Math.max(0.6, sizeM / 2) ? 1 : 0
  }
}
