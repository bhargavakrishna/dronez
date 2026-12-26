import type { DroneTelemetry, SnapshotMessage } from '@dronez/contract'

export interface TelemetrySample {
  readonly t: number
  readonly battery: number
  readonly gpsErrorM: number
  readonly motorHealth: number
  readonly speedMps: number
  readonly alt: number
}

export type TelemetryHistory = ReadonlyMap<string, readonly TelemetrySample[]>

export const HISTORY_SAMPLES = 300 // 30 s at 10 Hz

const sampleOf = (t: number, d: DroneTelemetry): TelemetrySample => ({
  t,
  battery: d.battery,
  gpsErrorM: d.gpsErrorM,
  motorHealth: d.motorHealth,
  speedMps: d.speedMps,
  alt: d.position.alt,
})

/**
 * Appends one snapshot to the per-drone ring buffers. A clock that goes backwards
 * (simulator restart) clears history rather than drawing a nonsense line.
 */
export function appendHistory(
  history: TelemetryHistory,
  snapshot: SnapshotMessage,
  max = HISTORY_SAMPLES,
): TelemetryHistory {
  const next = new Map<string, readonly TelemetrySample[]>()
  snapshot.drones.forEach((d) => {
    const prev = history.get(d.id) ?? []
    const last = prev[prev.length - 1]
    if (last && last.t === snapshot.timeS) return void next.set(d.id, prev)
    const base = last && last.t > snapshot.timeS ? [] : prev
    next.set(d.id, [...base.slice(-(max - 1)), sampleOf(snapshot.timeS, d)])
  })
  return next
}
