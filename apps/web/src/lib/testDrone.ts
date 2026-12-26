import type { DroneTelemetry } from '@dronez/contract'

/** Test fixture. */
export const drone = (over: Partial<DroneTelemetry>): DroneTelemetry => ({
  id: 'UAV-01', role: 'active', position: { lat: 0, lon: 0, alt: 30 }, speedMps: 0, headingDeg: 0, battery: 90,
  gpsErrorM: 1, motorHealth: 1, intent: [], gimbal: { pitchDeg: 90, yawOffsetDeg: 0 }, ...over,
})
