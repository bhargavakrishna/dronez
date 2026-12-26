import {
  Cartesian2,
  Color,
  LabelStyle,
  Material,
  NearFarScalar,
  VerticalOrigin,
  type Cartesian3,
  type Label,
  type LabelCollection,
  type PointPrimitive,
  type PointPrimitiveCollection,
  type Polyline,
  type PolylineCollection,
} from 'cesium'
import { createPrimitivePool, type PrimitivePool } from './primitivePool'

/** Drawn above terrain and other geometry so drones are never hidden. */
const ALWAYS_ON_TOP = Number.POSITIVE_INFINITY

const colorCache = new Map<string, Color>()
/** Colours are immutable value objects in practice, so sharing them is safe (unlike materials). */
export function color(hex: string, alpha = 1): Color {
  const key = `${hex}/${alpha}`
  const cached = colorCache.get(key) ?? Color.fromCssColorString(hex).withAlpha(alpha)
  colorCache.set(key, cached)
  return cached
}

export interface LineSpec {
  readonly positions: readonly Cartesian3[]
  readonly width: number
  readonly kind: 'Color' | 'PolylineDash'
  readonly color: Color
}

/** Each polyline owns its material: Cesium destroys it together with the polyline. */
export function createLinePool(lines: PolylineCollection): PrimitivePool<LineSpec> {
  const kinds = new WeakMap<Polyline, LineSpec['kind']>()
  return createPrimitivePool<Polyline, LineSpec>({
    create(spec) {
      const line = lines.add({
        positions: [...spec.positions],
        width: spec.width,
        material: Material.fromType(spec.kind, { color: spec.color }),
      })
      kinds.set(line, spec.kind)
      return line
    },
    update(line, spec) {
      if (kinds.get(line) !== spec.kind) return false
      line.positions = [...spec.positions]
      line.width = spec.width
      line.material.uniforms.color = spec.color
      return true
    },
    remove: (line) => void lines.remove(line),
  })
}

export interface PointSpec {
  readonly id?: string
  readonly position: Cartesian3
  readonly pixelSize: number
  readonly color: Color
  readonly outlineColor: Color
  readonly outlineWidth: number
}

export function createPointPool(points: PointPrimitiveCollection): PrimitivePool<PointSpec> {
  return createPrimitivePool<PointPrimitive, PointSpec>({
    create: (spec) => points.add({ ...spec, disableDepthTestDistance: ALWAYS_ON_TOP }),
    update(point, spec) {
      point.position = spec.position
      point.pixelSize = spec.pixelSize
      point.color = spec.color
      point.outlineColor = spec.outlineColor
      point.outlineWidth = spec.outlineWidth
      return true
    },
    remove: (point) => void points.remove(point),
  })
}

export interface LabelSpec {
  readonly id: string
  readonly position: Cartesian3
  readonly text: string
  readonly fillColor: Color
}

export function createLabelPool(labels: LabelCollection): PrimitivePool<LabelSpec> {
  return createPrimitivePool<Label, LabelSpec>({
    create: (spec) =>
      labels.add({
        ...spec,
        font: '600 13px system-ui, sans-serif',
        style: LabelStyle.FILL,
        // A plate, not an outline: the light street map swallows outlined text.
        showBackground: true,
        backgroundColor: color('#0b0f14', 0.85),
        backgroundPadding: new Cartesian2(6, 4),
        verticalOrigin: VerticalOrigin.BOTTOM,
        pixelOffset: new Cartesian2(0, -16),
        scaleByDistance: new NearFarScalar(600, 1, 3000, 0.5),
        disableDepthTestDistance: ALWAYS_ON_TOP,
      }),
    update(label, spec) {
      label.position = spec.position
      label.text = spec.text
      label.fillColor = spec.fillColor
      return true
    },
    remove: (label) => void labels.remove(label),
  })
}
