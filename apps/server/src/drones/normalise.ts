import type { Detection, DeviceTelemetry, DroneTelemetry } from '@dronez/contract'

/** Device report -> contract telemetry. The id comes from the device key, never from the message. */
export function toTelemetry(droneId: string, t: DeviceTelemetry, cameraLive: boolean): DroneTelemetry {
  return {
    id: droneId,
    role: t.role,
    position: t.position,
    speedMps: t.speedMps,
    headingDeg: ((t.headingDeg % 360) + 360) % 360,
    battery: t.battery,
    gpsErrorM: t.gpsErrorM,
    motorHealth: t.motorHealth ?? 1,
    intent: t.intent,
    gimbal: t.gimbal,
    camera: { live: cameraLive },
    ...(t.motorHealth === undefined ? { unreported: ['motorHealth' as const] } : {}),
  }
}

/**
 * A drone may only speak for itself: ids get its prefix, it is the only observer, and any face
 * result is dropped. Times move from the drone's clock to the server's.
 */
export function toDetections(
  droneId: string,
  reported: readonly Detection[],
  deviceTimeS: number,
  serverTimeS: number,
): readonly Detection[] {
  const offset = serverTimeS - deviceTimeS
  return reported.map(({ face: _face, ...d }) => ({
    ...d,
    id: `${droneId}:${d.id}`.slice(0, 64),
    observers: d.observers.slice(0, 1).map((o) => ({ ...o, droneId })),
    confirmedBy: [droneId],
    corroboration: 'single' as const,
    firstSeenS: Math.max(0, d.firstSeenS + offset),
    lastSeenS: Math.max(0, d.lastSeenS + offset),
  }))
}
