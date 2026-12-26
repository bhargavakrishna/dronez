import type { DroneTelemetry, GeoPosition, SnapshotMessage } from '@dronez/contract'
import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Math as CesiumMath,
  Color,
  LabelCollection,
  PointPrimitiveCollection,
  PolylineCollection,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  type Viewer,
} from 'cesium'
import type { DistanceMark } from '../hooks/useDistanceTool'
import { needsRecentre, type LatLon } from '../lib/mapFollow'
import { formatDistance, measureFrom } from '../lib/measure'
import { droneTone, SCENE_COLORS, TONE_COLORS, worstSeverityByDrone } from '../lib/status'
import { color, createLabelPool, createLinePool, createPointPool } from './cesiumPools'
import { DETECTION_PICK_PREFIX, drawDetections } from './detectionLayer'

export interface SceneCallbacks {
  /** A click on the ground. True when it was used, so that it selects nothing. */
  onPickPoint(position: LatLon): boolean
  onSelect(droneId: string | null): void
  onMoveTarget(position: { lat: number; lon: number }): void
  onSelectDetection(detectionId: string): void
  /** The operator dragged or zoomed the map, so it should stop following. */
  onUserMove(): void
}

export interface CameraMode {
  /** Straight down, north up: the usual operations map. Otherwise the tilted 3D view. */
  readonly overhead: boolean
  readonly followId: string | null
}

export interface SwarmScene {
  update(snapshot: SnapshotMessage, selectedId: string | null, selectedDetectionId: string | null, distance: DistanceMark | null): void
  setCamera(mode: CameraMode): void
  /** Glides the camera to look at a point while keeping the operator's heading. */
  focus(position: GeoPosition): void
  destroy(): void
}

const PICK_PREFIX = 'drone:'
/** Shows roughly a 400 m wide area. */
const OVERHEAD_ALT_M = 350
const OVERHEAD_VIEW_M = 400
const HEADING_LINE_M = 35
const DRAG_PX = 5
const M_PER_DEG = 111_195
/** Must stand out on the pale street map. */
const DISTANCE_COLOR = '#6a1b9a'

const toCartesian = (p: GeoPosition): Cartesian3 => Cartesian3.fromDegrees(p.lon, p.lat, p.alt)

function ahead(p: GeoPosition, headingDeg: number): GeoPosition {
  const rad = CesiumMath.toRadians(headingDeg)
  const lat = p.lat + (Math.cos(rad) * HEADING_LINE_M) / M_PER_DEG
  const lon = p.lon + (Math.sin(rad) * HEADING_LINE_M) / (M_PER_DEG * Math.cos(CesiumMath.toRadians(p.lat)))
  return { ...p, lat, lon }
}

function bindUserMove(viewer: Viewer, handler: ScreenSpaceEventHandler, onUserMove: () => void): void {
  let down: Cartesian2 | null = null
  handler.setInputAction((e: ScreenSpaceEventHandler.PositionedEvent) => (down = Cartesian2.clone(e.position)), ScreenSpaceEventType.LEFT_DOWN)
  handler.setInputAction((e: ScreenSpaceEventHandler.PositionedEvent) => {
    if (down && Cartesian2.distance(down, e.position) > DRAG_PX) onUserMove()
    down = null
  }, ScreenSpaceEventType.LEFT_UP)
  handler.setInputAction(onUserMove, ScreenSpaceEventType.WHEEL)
}

function groundAt(viewer: Viewer, at: Cartesian2): LatLon | null {
  const hit = viewer.camera.pickEllipsoid(at)
  if (!hit) return null
  const { latitude, longitude } = Cartographic.fromCartesian(hit)
  return { lat: CesiumMath.toDegrees(latitude), lon: CesiumMath.toDegrees(longitude) }
}

function bindInput(viewer: Viewer, callbacks: SceneCallbacks): ScreenSpaceEventHandler {
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
  handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
    const ground = groundAt(viewer, event.position)
    if (ground && callbacks.onPickPoint(ground)) return
    const picked: unknown = viewer.scene.pick(event.position)
    const id = (picked as { id?: unknown } | undefined)?.id
    if (typeof id === 'string' && id.startsWith(DETECTION_PICK_PREFIX)) {
      return callbacks.onSelectDetection(id.slice(DETECTION_PICK_PREFIX.length))
    }
    callbacks.onSelect(typeof id === 'string' && id.startsWith(PICK_PREFIX) ? id.slice(PICK_PREFIX.length) : null)
  }, ScreenSpaceEventType.LEFT_CLICK)
  handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
    const ground = groundAt(viewer, event.position)
    if (ground) callbacks.onMoveTarget(ground)
  }, ScreenSpaceEventType.RIGHT_CLICK)
  return handler
}

/** Renders swarm snapshots: drones, altitude stems, mesh links, intent paths and the formation target. */
export function createSwarmScene(viewer: Viewer, callbacks: SceneCallbacks): SwarmScene {
  const { primitives } = viewer.scene
  const lineCollection = primitives.add(new PolylineCollection()) as PolylineCollection
  const pointCollection = primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection
  const labelCollection = primitives.add(new LabelCollection()) as LabelCollection
  const lines = createLinePool(lineCollection)
  const points = createPointPool(pointCollection)
  const labels = createLabelPool(labelCollection)
  const handler = bindInput(viewer, callbacks)
  bindUserMove(viewer, handler, callbacks.onUserMove)
  let framed = false
  let mode: CameraMode = { overhead: false, followId: null }
  let centre: LatLon | null = null

  const frameOnce = (base: GeoPosition): void => {
    if (framed) return
    framed = true
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(base.lon, base.lat - 0.0035, 320),
      orientation: { heading: 0, pitch: CesiumMath.toRadians(-38), roll: 0 },
    })
  }

  const lookDown = (p: LatLon, seconds: number): void => {
    centre = p
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(p.lon, p.lat, OVERHEAD_ALT_M),
      orientation: { heading: 0, pitch: CesiumMath.toRadians(-90), roll: 0 },
      duration: seconds,
    })
  }

  const placeCamera = (base: GeoPosition, byId: ReadonlyMap<string, DroneTelemetry>): void => {
    if (!mode.overhead) return frameOnce(base)
    const followed = mode.followId ? byId.get(mode.followId) : undefined
    const move = followed ? needsRecentre(centre, followed.position, OVERHEAD_VIEW_M) : centre === null
    if (move) lookDown(followed?.position ?? base, centre ? 0.8 : 0)
  }

  const drawLinks = (snapshot: SnapshotMessage, byId: ReadonlyMap<string, DroneTelemetry>): void => {
    snapshot.links.forEach((link) => {
      const a = byId.get(link.a)
      const b = byId.get(link.b)
      if (!a || !b) return
      const alpha = Math.round((0.15 + link.quality * 0.6) * 10) / 10
      lines.upsert(`link:${link.a}:${link.b}`, {
        positions: [toCartesian(a.position), toCartesian(b.position)],
        width: 1.5,
        kind: 'Color',
        color: color(SCENE_COLORS.link, alpha),
      })
    })
  }

  const drawDrone = (drone: DroneTelemetry, hex: string, selected: boolean): void => {
    const position = toCartesian(drone.position)
    if (drone.position.alt > 0.5) {
      lines.upsert(`stem:${drone.id}`, {
        positions: [toCartesian({ ...drone.position, alt: 0 }), position],
        width: 1,
        kind: 'Color',
        color: color(SCENE_COLORS.stem, 0.5),
      })
    }
    lines.upsert(`heading:${drone.id}`, {
      positions: [position, toCartesian(ahead(drone.position, drone.headingDeg))],
      width: 3,
      kind: 'Color',
      color: color(hex),
    })
    if (drone.intent.length > 0) {
      lines.upsert(`intent:${drone.id}`, {
        positions: [position, ...drone.intent.map(toCartesian)],
        width: 2,
        kind: 'PolylineDash',
        color: color(hex, 0.9),
      })
    }
    points.upsert(`drone:${drone.id}`, {
      id: `${PICK_PREFIX}${drone.id}`,
      position,
      pixelSize: selected ? 18 : 14,
      color: color(hex),
      outlineColor: selected ? Color.WHITE : color('#0b0f14'),
      outlineWidth: selected ? 3 : 2,
    })
    labels.upsert(drone.id, {
      id: `${PICK_PREFIX}${drone.id}`,
      position,
      text: drone.id,
      fillColor: color(SCENE_COLORS.label),
    })
  }

  const drawTarget = (target: GeoPosition): void => {
    lines.upsert('target:stem', {
      positions: [toCartesian({ ...target, alt: 0 }), toCartesian(target)],
      width: 1,
      kind: 'PolylineDash',
      color: color(SCENE_COLORS.target, 0.6),
    })
    points.upsert('target', {
      position: toCartesian(target),
      pixelSize: 12,
      color: Color.TRANSPARENT,
      outlineColor: color(SCENE_COLORS.target),
      outlineWidth: 2,
    })
  }

  const drawDistance = (from: GeoPosition, point: LatLon): void => {
    const end = toCartesian({ ...point, alt: 0 })
    lines.upsert('distance', { positions: [toCartesian(from), end], width: 3, kind: 'PolylineDash', color: color(DISTANCE_COLOR) })
    points.upsert('distance', { position: end, pixelSize: 12, color: color(DISTANCE_COLOR), outlineColor: Color.WHITE, outlineWidth: 2 })
    labels.upsert('distance', { id: 'distance', position: end, text: formatDistance(measureFrom(from, point).groundM), fillColor: Color.WHITE })
  }

  return {
    update(snapshot, selectedId, selectedDetectionId, distance) {
      const byId = new Map(snapshot.drones.map((d) => [d.id, d]))
      placeCamera(snapshot.base, byId)
      const worst = worstSeverityByDrone(snapshot.alerts)
      drawLinks(snapshot, byId)
      drawTarget(snapshot.target)
      const from = distance && byId.get(distance.droneId)
      if (from) drawDistance(from.position, distance.point)
      drawDetections({ lines, points, labels }, snapshot.detections, byId, selectedDetectionId)
      snapshot.drones.forEach((d) => drawDrone(d, TONE_COLORS[droneTone(d, worst)], d.id === selectedId))
      lines.sweep()
      points.sweep()
      labels.sweep()
    },
    setCamera(next) {
      if (next.overhead !== mode.overhead) framed = false
      if (next.overhead !== mode.overhead || (next.followId && next.followId !== mode.followId)) centre = null
      mode = next
    },
    focus(position) {
      if (mode.overhead) return lookDown(position, 0.8)
      const { heading } = viewer.camera
      // Stand off behind the point along the current heading so it lands mid-screen.
      const back = 0.0022
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(
          position.lon - Math.sin(heading) * back,
          position.lat - Math.cos(heading) * back,
          220,
        ),
        orientation: { heading, pitch: CesiumMath.toRadians(-40), roll: 0 },
        duration: 1.2,
      })
    },
    destroy() {
      handler.destroy()
      if (viewer.isDestroyed()) return
      // Removing a collection destroys it and everything it owns (materials included).
      primitives.remove(lineCollection)
      primitives.remove(pointCollection)
      primitives.remove(labelCollection)
    },
  }
}
