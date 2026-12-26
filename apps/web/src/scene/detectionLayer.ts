import type { Detection, DroneTelemetry, GeoPosition } from '@dronez/contract'
import { Cartesian3, Color } from 'cesium'
import { SEVERITY_COLORS } from '../lib/detections'
import { color, type LabelSpec, type LineSpec, type PointSpec } from './cesiumPools'
import type { PrimitivePool } from './primitivePool'

export const DETECTION_PICK_PREFIX = 'det:'

const RING_RADIUS_M = 9
const RING_SEGMENTS = 24
const DEG = Math.PI / 180
const EARTH_R = 6_378_137

/** Ground ring in local metres around a geo point (fine at ring scale). */
function ring(p: GeoPosition, radiusM: number): Cartesian3[] {
  return Array.from({ length: RING_SEGMENTS + 1 }, (_, i) => {
    const a = (i / RING_SEGMENTS) * 2 * Math.PI
    const dLat = (Math.cos(a) * radiusM) / EARTH_R / DEG
    const dLon = (Math.sin(a) * radiusM) / (EARTH_R * Math.cos(p.lat * DEG)) / DEG
    return Cartesian3.fromDegrees(p.lon + dLon, p.lat + dLat, 0.5)
  })
}

export interface DetectionPools {
  readonly lines: PrimitivePool<LineSpec>
  readonly points: PrimitivePool<PointSpec>
  readonly labels: PrimitivePool<LabelSpec>
}

/** More named detections than this cover each other on the map. */
const MAX_LABELS = 3

/**
 * XAI overlay for AI detections: a ground ring (solid = swarm-verified, dashed = single source),
 * sightlines from every drone currently seeing it, a live ground trace for movers, and a label with the
 * model's own words (plus a watchlist id on a face match).
 */
export function drawDetections(
  pools: DetectionPools,
  detections: readonly Detection[],
  drones: ReadonlyMap<string, DroneTelemetry>,
  selectedId: string | null,
): void {
  const crowded = detections.length > MAX_LABELS
  detections.forEach((d) => {
    if (!d.position) return
    const hex = SEVERITY_COLORS[d.severity]
    const lost = d.status === 'lost'
    const selected = d.id === selectedId
    const alpha = lost ? 0.35 : 1
    const ground = { ...d.position, alt: 0.5 }
    const groundC = Cartesian3.fromDegrees(ground.lon, ground.lat, ground.alt)

    pools.lines.upsert(`det-ring:${d.id}`, {
      positions: ring(ground, selected ? RING_RADIUS_M * 1.6 : RING_RADIUS_M),
      width: selected ? 3 : 2,
      kind: d.corroboration === 'swarm' ? 'Color' : 'PolylineDash',
      color: color(hex, alpha),
    })
    if (d.track && d.track.length >= 2)
      pools.lines.upsert(`det-track:${d.id}`, {
        positions: d.track.map((p) => Cartesian3.fromDegrees(p.lon, p.lat, 0.6)),
        width: selected ? 3 : 2,
        kind: 'Color',
        color: color(hex, lost ? 0.25 : 0.7),
      })
    d.observers.forEach((o) => {
      const drone = drones.get(o.droneId)
      if (!drone) return
      pools.lines.upsert(`det-sight:${d.id}:${o.droneId}`, {
        positions: [Cartesian3.fromDegrees(drone.position.lon, drone.position.lat, drone.position.alt), groundC],
        width: 1,
        kind: 'PolylineDash',
        color: color(hex, 0.55),
      })
    })
    pools.points.upsert(`det:${d.id}`, {
      id: `${DETECTION_PICK_PREFIX}${d.id}`,
      position: groundC,
      pixelSize: selected ? 12 : 8,
      color: color(hex, alpha),
      outlineColor: d.corroboration === 'swarm' ? Color.WHITE : color('#000000', 0.8),
      outlineWidth: selected ? 3 : 1.5,
    })
    // In a crowd only what matters is named; the rest is one click away.
    if (crowded && !selected && d.severity !== 'critical') return
    pools.labels.upsert(`det:${d.id}`, {
      id: `${DETECTION_PICK_PREFIX}${d.id}`,
      position: groundC,
      text: `${d.label} ${Math.round(d.confidence * 100)}%${d.face?.status === 'match' ? ` · ${d.face.subjectId ?? 'match'}` : ''}${lost ? ' (lost)' : ''}`,
      fillColor: color(hex, lost ? 0.6 : 1),
    })
  })
}
