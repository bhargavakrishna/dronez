import type { Formation } from '@dronez/contract'
import { vec3, type Vec3 } from '../math/vector'

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
/** Altitude layers (m) used to stagger dispersed drones so they never share a plane. */
const DISPERSION_LAYERS = [0, 6, 12] as const

/** V-shape: leader at the apex, wings trailing back alternately left and right. */
function vShape(count: number, spacing: number): Vec3[] {
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return vec3()
    const rank = Math.ceil(i / 2)
    const side = i % 2 === 1 ? -1 : 1
    return vec3(side * rank * spacing, -rank * spacing, 0)
  })
}

/** Square-ish grid centred on the formation origin. */
function grid(count: number, spacing: number): Vec3[] {
  const cols = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / cols)
  return Array.from({ length: count }, (_, i) => {
    const col = i % cols
    const row = Math.floor(i / cols)
    return vec3((col - (cols - 1) / 2) * spacing, -(row - (rows - 1) / 2) * spacing, 0)
  })
}

/** Perimeter ring whose circumference keeps neighbours at least `spacing` apart. */
function ring(count: number, spacing: number): Vec3[] {
  // Chord between adjacent slots is 2R·sin(π/n); solve for R so the chord equals `spacing`.
  const radius = count < 2 ? spacing : Math.max(spacing, spacing / (2 * Math.sin(Math.PI / count)))
  return Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count
    return vec3(radius * Math.sin(angle), radius * Math.cos(angle), 0)
  })
}

/** Sunflower spiral over a wider area with staggered altitude layers. */
function dispersion(count: number, spacing: number): Vec3[] {
  const radialStep = spacing * 1.6
  return Array.from({ length: count }, (_, i) => {
    const r = radialStep * Math.sqrt(i + 0.5)
    const angle = i * GOLDEN_ANGLE
    const layer = DISPERSION_LAYERS[i % DISPERSION_LAYERS.length] ?? 0
    return vec3(r * Math.sin(angle), r * Math.cos(angle), layer)
  })
}

const BUILDERS: Record<Formation, (count: number, spacing: number) => Vec3[]> = {
  v: vShape,
  grid,
  ring,
  dispersion,
}

/** Slot offsets in the formation's local frame (+y forward, +x right, +z up). */
export function formationOffsets(formation: Formation, count: number, spacing: number): readonly Vec3[] {
  if (count <= 0) return []
  return BUILDERS[formation](count, spacing)
}

/** Slot spacing derived from the operator's minimum-separation constraint. */
export const slotSpacing = (minSeparationM: number): number => Math.max(minSeparationM * 2, 8)
