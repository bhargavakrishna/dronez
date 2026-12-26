import type { DroneTelemetry, GeoPosition } from '@dronez/contract'
import { useEffect, useRef } from 'react'
import { SEVERITY_COLORS, toLocalMeters, type FeedHit } from '../../lib/detections'

interface SyntheticSensorProps {
  readonly drone: DroneTelemetry
  readonly base: GeoPosition
  readonly hits: readonly FeedHit[]
}

/** Must match the simulator's camera so synthetic ground motion lines up with the boxes. */
const HALF_FOV_TAN = Math.tan((84 * Math.PI) / 360)
const GRID_M = 10
const ROAD_M = 100

/** Deterministic 0..1 from integer cell coordinates, so terrain is stable as the drone moves. */
const cellNoise = (cx: number, cy: number): number => {
  const s = Math.sin(cx * 127.1 + cy * 311.7) * 43_758.5453
  return s - Math.floor(s)
}

function drawGround(ctx: CanvasRenderingContext2D, w: number, h: number, origin: { x: number; y: number }, pxPerM: number, headingRad: number): void {
  const reach = Math.hypot(w, h) / 2 / pxPerM
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate(-headingRad)
  ctx.scale(pxPerM, pxPerM)
  const x0 = Math.floor((origin.x - reach) / GRID_M)
  const x1 = Math.ceil((origin.x + reach) / GRID_M)
  const y0 = Math.floor((origin.y - reach) / GRID_M)
  const y1 = Math.ceil((origin.y + reach) / GRID_M)
  for (let cx = x0; cx <= x1; cx += 1) {
    for (let cy = y0; cy <= y1; cy += 1) {
      const n = cellNoise(cx, cy)
      ctx.fillStyle = `rgba(${60 + n * 40}, ${80 + n * 50}, ${55 + n * 25}, ${0.35 + n * 0.4})`
      ctx.fillRect(cx * GRID_M - origin.x, -(cy * GRID_M - origin.y) - GRID_M, GRID_M, GRID_M)
    }
  }
  ctx.strokeStyle = 'rgba(200, 210, 190, 0.35)'
  ctx.lineWidth = 3
  const r0 = Math.floor((origin.x - reach) / ROAD_M)
  const r1 = Math.ceil((origin.x + reach) / ROAD_M)
  for (let r = r0; r <= r1; r += 1) {
    ctx.beginPath()
    ctx.moveTo(r * ROAD_M - origin.x, -reach * 2)
    ctx.lineTo(r * ROAD_M - origin.x, reach * 2)
    ctx.stroke()
  }
  const s0 = Math.floor((origin.y - reach) / ROAD_M)
  const s1 = Math.ceil((origin.y + reach) / ROAD_M)
  for (let r = s0; r <= s1; r += 1) {
    ctx.beginPath()
    ctx.moveTo(-reach * 2, -(r * ROAD_M - origin.y))
    ctx.lineTo(reach * 2, -(r * ROAD_M - origin.y))
    ctx.stroke()
  }
  ctx.restore()
}

function drawSignatures(ctx: CanvasRenderingContext2D, w: number, h: number, hits: readonly FeedHit[]): void {
  hits.forEach(({ detection, observation }) => {
    const b = observation.bbox
    if (!b) return
    const cx = (b.x + b.w / 2) * w
    const cy = (b.y + b.h / 2) * h
    const r = Math.max(4, (b.w * w) / 2)
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    g.addColorStop(0, `${SEVERITY_COLORS[detection.severity]}cc`)
    g.addColorStop(1, 'transparent')
    ctx.fillStyle = g
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
  })
}

/**
 * Stand-in for a camera when the gateway publishes no media stream: ground texture moving
 * under the drone at the right scale and heading, with a heat signature where the AI saw something.
 * Clearly marked "SIM" in the HUD; the overlay on top is identical for real video.
 */
export function SyntheticSensor({ drone, base, hits }: SyntheticSensorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { clientWidth: w, clientHeight: h } = canvas
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    ctx.fillStyle = '#0d1410'
    ctx.fillRect(0, 0, w, h)
    const alt = Math.max(1, drone.position.alt)
    const pxPerM = w / (2 * alt * HALF_FOV_TAN)
    drawGround(ctx, w, h, toLocalMeters(base, drone.position), pxPerM, (drone.headingDeg * Math.PI) / 180)
    drawSignatures(ctx, w, h, hits)
  }, [drone, base, hits])

  return <canvas ref={canvasRef} className="feed-media" aria-hidden="true" />
}
