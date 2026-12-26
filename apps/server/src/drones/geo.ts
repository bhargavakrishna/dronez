import type { DeviceTelemetry } from '@dronez/contract'

const EARTH_RADIUS_M = 6_378_137
const RAD = Math.PI / 180
/** Beyond this a small angle error moves the estimate by tens of metres, so give no position. */
const MAX_RANGE_M = 400

interface LatLon {
  readonly lat: number
  readonly lon: number
}

export function distanceM(a: LatLon, b: LatLon): number {
  const x = (b.lon - a.lon) * RAD * Math.cos(((a.lat + b.lat) / 2) * RAD)
  return Math.hypot(x, (b.lat - a.lat) * RAD) * EARTH_RADIUS_M
}

/**
 * Where a point in the picture meets the ground, assuming flat ground at take-off height.
 * `u`, `v` are 0..1 from the top left. An estimate: good to a few metres when close, null when not.
 */
export function locateOnGround(t: DeviceTelemetry, u: number, v: number, aspect: number): LatLon | null {
  const tanH = Math.tan((t.hfovDeg / 2) * RAD)
  const right = (2 * u - 1) * tanH
  const up = ((1 - 2 * v) * tanH) / aspect
  const pitch = t.gimbal.pitchDeg * RAD
  const forward = Math.cos(pitch) + up * Math.sin(pitch)
  const down = Math.sin(pitch) - up * Math.cos(pitch)
  if (down <= 0.02 || t.position.alt <= 0) return null
  const k = t.position.alt / down
  if (Math.hypot(forward, right) * k > MAX_RANGE_M) return null
  const yaw = (t.headingDeg + t.gimbal.yawOffsetDeg) * RAD
  const north = (forward * Math.cos(yaw) - right * Math.sin(yaw)) * k
  const east = (forward * Math.sin(yaw) + right * Math.cos(yaw)) * k
  return {
    lat: t.position.lat + north / EARTH_RADIUS_M / RAD,
    lon: t.position.lon + east / (EARTH_RADIUS_M * Math.cos(t.position.lat * RAD)) / RAD,
  }
}
