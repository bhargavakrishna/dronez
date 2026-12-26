import type { Alert, AlertAction, AlertKind, Severity } from '@dronez/contract'

export const THRESHOLDS = {
  battery: { warning: 30, critical: 15 },
  gpsErrorM: { warning: 5, critical: 10 },
  motorHealth: { warning: 0.7, critical: 0.4 },
} as const

const SEVERITY_PENALTY: Record<Severity, number> = { warning: 5, critical: 15 }
const SEVERITY_RANK: Record<Severity, number> = { critical: 0, warning: 1 }

export interface HealthInput {
  readonly id: string
  readonly battery: number
  readonly gpsErrorM: number
  readonly motorHealth: number
}

export interface HealthContext {
  /** Ids of active drones that currently have at least one comm link. */
  readonly connected: ReadonlySet<string>
  /** Whether a charged reserve is available to swap in. */
  readonly reserveAvailable: boolean
}

const below = (value: number, t: { warning: number; critical: number }): Severity | null =>
  value < t.critical ? 'critical' : value < t.warning ? 'warning' : null

const above = (value: number, t: { warning: number; critical: number }): Severity | null =>
  value > t.critical ? 'critical' : value > t.warning ? 'warning' : null

function replaceAction(droneId: string, reserveAvailable: boolean): AlertAction {
  return reserveAvailable
    ? { label: `Swap ${droneId} with reserve`, command: { type: 'swap_with_reserve', droneId } }
    : { label: `Return ${droneId} to base`, command: { type: 'return_to_base', droneId } }
}

function rtbAction(droneId: string): AlertAction {
  return { label: `Return ${droneId} to base`, command: { type: 'return_to_base', droneId } }
}

const makeAlert = (
  droneId: string,
  kind: AlertKind,
  severity: Severity,
  message: string,
  action: AlertAction | null,
): Alert => ({ id: `${droneId}:${kind}`, droneId, kind, severity, message, action })

/** Anomalies for a single active drone. Nominal drones produce no alerts. */
export function droneAlerts(d: HealthInput, ctx: HealthContext): readonly Alert[] {
  const battery = below(d.battery, THRESHOLDS.battery)
  const gps = above(d.gpsErrorM, THRESHOLDS.gpsErrorM)
  const motor = below(d.motorHealth, THRESHOLDS.motorHealth)
  const isolated = !ctx.connected.has(d.id)

  return [
    battery &&
      makeAlert(
        d.id,
        'low_battery',
        battery,
        `Battery ${d.battery.toFixed(0)}%`,
        replaceAction(d.id, ctx.reserveAvailable),
      ),
    gps &&
      makeAlert(
        d.id,
        'gps_drift',
        gps,
        `GPS error ±${d.gpsErrorM.toFixed(1)} m`,
        gps === 'critical' ? rtbAction(d.id) : null,
      ),
    motor &&
      makeAlert(
        d.id,
        'motor_degradation',
        motor,
        `Motor health ${(d.motorHealth * 100).toFixed(0)}%`,
        replaceAction(d.id, ctx.reserveAvailable),
      ),
    isolated && makeAlert(d.id, 'link_loss', 'warning', 'No mesh link to swarm', null),
  ].filter((a): a is Alert => Boolean(a))
}

/** Critical first, then by drone id for a stable queue order. */
export function sortAlerts(alerts: readonly Alert[]): readonly Alert[] {
  return [...alerts].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.droneId.localeCompare(b.droneId),
  )
}

/**
 * Single aggregate score (0-100). Every active drone carrying one critical alert drives it to 0;
 * a fully nominal swarm scores 100.
 */
export function healthScore(activeCount: number, alerts: readonly Alert[]): number {
  if (activeCount === 0) return 0
  const penalty = alerts.reduce((sum, a) => sum + SEVERITY_PENALTY[a.severity], 0)
  const worst = activeCount * SEVERITY_PENALTY.critical
  return Math.max(0, Math.round(100 * (1 - penalty / worst)))
}
