import {
  DETECTION_LIMITS,
  type Alert,
  type AlertKind,
  type Detection,
  type DroneTelemetry,
  type GeoPosition,
  type ReviewStatus,
  type Severity,
  type Sighting,
  type SnapshotMessage,
  type SwarmConstraints,
} from '@dronez/contract'

/** The latest thing known about one drone. Published by its node; stored once a second. */
export interface DroneState {
  readonly droneId: string
  /** Connection number. A replaced connection's late messages carry a lower one and are ignored. */
  readonly epoch: number
  /** Server clock, epoch ms: a drone's own clock is never trusted for freshness. */
  readonly at: number
  readonly telemetry: DroneTelemetry
  readonly detections: readonly Detection[]
}

/** What operators set for a site. Stored, so every node and every later viewer sees the same. */
export interface Steering {
  readonly constraints: SwarmConstraints
  readonly target: GeoPosition | null
}

export type SiteEvent =
  | { readonly kind: 'state'; readonly state: DroneState }
  | { readonly kind: 'sighting'; readonly sighting: Sighting }
  | ({ readonly kind: 'steering' } & Steering)
  | { readonly kind: 'ack'; readonly id: string; readonly error: string | null }

/** No telemetry for this long = link lost. */
export const LINK_TIMEOUT_MS = 3000
/** After this, what an offline drone last saw is history (see the sightings list), not a current alert. */
const LAST_SEEN_MS = 60_000
export const DEFAULT_CONSTRAINTS: SwarmConstraints = { minSeparationM: 8, maxSpeedMps: 8, avoidance: 0.6 }

export const isOnline = (s: DroneState, now: number): boolean => now - s.at < LINK_TIMEOUT_MS

const level = (v: number, warn: number, critical: number): Severity | null =>
  v >= critical ? 'critical' : v >= warn ? 'warning' : null

function alertsFor(s: DroneState, now: number): readonly Alert[] {
  const { droneId, telemetry: t } = s
  const make = (kind: AlertKind, severity: Severity | null, message: string, home = false): readonly Alert[] =>
    severity
      ? [
          {
            id: `${droneId}:${kind}`, droneId, kind, severity, message,
            action: home ? { label: `Return ${droneId} to base`, command: { type: 'return_to_base', droneId } } : null,
          },
        ]
      : []
  // Old vitals say nothing about now: the lost link is the only honest alert.
  if (!isOnline(s, now)) {
    const ago = Math.round((now - s.at) / 1000)
    return make('link_loss', 'critical', `No contact for ${ago < 120 ? `${ago} s` : `${Math.round(ago / 60)} min`}`)
  }
  if (t.role === 'reserve') return []
  return [
    ...make('low_battery', level(-t.battery, -30, -15), `Battery ${t.battery.toFixed(0)}%`, true),
    ...make('gps_drift', level(t.gpsErrorM, 5, 10), `GPS error ±${t.gpsErrorM.toFixed(1)} m`, true),
    ...(t.unreported?.includes('motorHealth')
      ? []
      : make('motor_degradation', level(-t.motorHealth, -0.7, -0.4), `Motor health ${(t.motorHealth * 100).toFixed(0)}%`, true)),
  ]
}

function health(states: readonly DroneState[], alerts: readonly Alert[]): number {
  if (states.length === 0) return 0
  const penalty = alerts.reduce((sum, a) => sum + (a.severity === 'critical' ? 60 : 20), 0)
  return Math.max(0, Math.round(100 - penalty / states.length))
}

function applyReview(d: Detection, reviews: ReadonlyMap<string, ReviewStatus>): Detection {
  const review = d.face?.sightingId ? reviews.get(d.face.sightingId) : undefined
  if (!d.face || !review) return d
  return { ...d, severity: review === 'rejected' ? 'info' : d.severity, face: { ...d.face, review } }
}

export interface SnapshotInput {
  readonly base: GeoPosition
  readonly states: readonly DroneState[]
  readonly constraints: SwarmConstraints
  readonly target: GeoPosition | null
  readonly reviews: ReadonlyMap<string, ReviewStatus>
  readonly now: number
}

const SEVERITY_RANK = { critical: 0, warning: 1, info: 2 } as const

/** Everything a console needs for one site, in the shape it already understands. Pure. */
export function composeSnapshot({ base, states, constraints, target, reviews, now }: SnapshotInput): SnapshotMessage {
  const alerts = states
    .flatMap((s) => alertsFor(s, now))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.id.localeCompare(b.id))
  const detections = states
    .filter((s) => now - s.at < LAST_SEEN_MS)
    .flatMap((s) =>
      s.detections.map((d) => (isOnline(s, now) ? d : { ...d, status: 'lost' as const, observers: [] })),
    )
    .map((d) => applyReview(d, reviews))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, DETECTION_LIMITS.maxDetections)
  return {
    type: 'snapshot',
    timeS: now / 1000,
    healthScore: health(states, alerts),
    formation: 'v',
    constraints,
    target: target ?? states[0]?.telemetry.position ?? base,
    base,
    drones: states.map((s) => {
      const online = isOnline(s, now)
      return {
        ...s.telemetry,
        ...(online ? {} : { speedMps: 0, intent: [] }),
        link: { online, lastSeenAt: s.at },
        camera: { live: online && s.telemetry.camera?.live === true },
      }
    }),
    links: [],
    alerts,
    detections,
  }
}

export function summarise(states: readonly DroneState[], now: number) {
  const online = states.filter((s) => isOnline(s, now))
  return {
    activeDrones: online.filter((s) => s.telemetry.role !== 'reserve').length,
    reserveDrones: online.filter((s) => s.telemetry.role === 'reserve').length,
    liveDetections: online.flatMap((s) => s.detections).filter((d) => d.status === 'tracking').length,
    healthScore: health(states, states.flatMap((s) => alertsFor(s, now))),
  }
}
