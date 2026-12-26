import type { Alert, DroneTelemetry, Formation, Severity, SwarmConstraints } from '@dronez/contract'

export type Tone = 'nominal' | 'warning' | 'critical' | 'reserve' | 'returning'
export type HealthBand = 'good' | 'degraded' | 'poor'

/** Single source of colour for both the CSS panels and the Cesium scene. */
export const TONE_COLORS: Record<Tone, string> = {
  nominal: '#4fc3f7',
  warning: '#f5b041',
  critical: '#ef5350',
  reserve: '#6b7785',
  returning: '#b39ddb',
}

export const SCENE_COLORS = {
  link: '#26a69a',
  stem: '#8b98a8',
  target: '#ffffff',
  label: '#e6edf3',
} as const

export const FORMATION_LABELS: Record<Formation, string> = {
  v: 'V-shape',
  grid: 'Grid',
  ring: 'Perimeter ring',
  dispersion: 'Dispersion',
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 2, warning: 1 }

/** Worst alert severity per drone id. */
export function worstSeverityByDrone(alerts: readonly Alert[]): ReadonlyMap<string, Severity> {
  return alerts.reduce((map, a) => {
    const current = map.get(a.droneId)
    return current && SEVERITY_ORDER[current] >= SEVERITY_ORDER[a.severity]
      ? map
      : new Map(map).set(a.droneId, a.severity)
  }, new Map<string, Severity>())
}

export function droneTone(drone: DroneTelemetry, worst: ReadonlyMap<string, Severity>): Tone {
  if (drone.role === 'reserve') return 'reserve'
  if (drone.role === 'returning') return 'returning'
  return worst.get(drone.id) ?? 'nominal'
}

export function healthBand(score: number): HealthBand {
  if (score >= 80) return 'good'
  if (score >= 50) return 'degraded'
  return 'poor'
}

export interface RoleCounts {
  readonly active: number
  readonly reserve: number
  readonly returning: number
}

export function countRoles(drones: readonly DroneTelemetry[]): RoleCounts {
  return drones.reduce<RoleCounts>((c, d) => ({ ...c, [d.role]: c[d.role] + 1 }), {
    active: 0,
    reserve: 0,
    returning: 0,
  })
}

export const sameConstraints = (a: SwarmConstraints, b: SwarmConstraints): boolean =>
  a.minSeparationM === b.minSeparationM && a.maxSpeedMps === b.maxSpeedMps && a.avoidance === b.avoidance

/** Real servers send epoch seconds; the simulator counts from its own start. */
const EPOCH_FROM_S = 1_000_000_000

export const formatClock = (seconds: number): string => {
  if (seconds >= EPOCH_FROM_S) return `${new Date(seconds * 1000).toISOString().slice(11, 19)}Z`
  const total = Math.max(0, Math.floor(seconds))
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `T+${mm}:${ss}`
}
