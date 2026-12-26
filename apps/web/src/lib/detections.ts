import type {
  Alert,
  Detection,
  DroneTelemetry,
  FaceResult,
  GeoPosition,
  Observation,
  SeverityLevel,
} from '@dronez/contract'

/** Status colours: severity is the one dimension every anomaly type shares, whatever its label. */
export const SEVERITY_COLORS: Record<SeverityLevel, string> = {
  info: '#4fc3f7',
  warning: '#f5b041',
  critical: '#ef5350',
}

export const SEVERITY_ICON: Record<SeverityLevel, string> = { info: 'ℹ', warning: '▲', critical: '◆' }

const SEVERITY_RANK: Record<SeverityLevel, number> = { critical: 0, warning: 1, info: 2 }

export interface DetectionSummary {
  readonly live: number
  readonly swarm: number
  readonly single: number
  readonly lost: number
  readonly critical: number
}

export function summarizeDetections(detections: readonly Detection[]): DetectionSummary {
  return detections.reduce<DetectionSummary>(
    (s, d) =>
      d.status === 'lost'
        ? { ...s, lost: s.lost + 1 }
        : {
            ...s,
            live: s.live + 1,
            swarm: s.swarm + Number(d.corroboration === 'swarm'),
            single: s.single + Number(d.corroboration === 'single'),
            critical: s.critical + Number(d.severity === 'critical'),
          },
    { live: 0, swarm: 0, single: 0, lost: 0, critical: 0 },
  )
}

export interface FeedHit {
  readonly detection: Detection
  readonly observation: Observation
}

/** What each drone's sensor is seeing right now. */
export function hitsByDrone(detections: readonly Detection[]): ReadonlyMap<string, readonly FeedHit[]> {
  return detections.reduce((map, detection) => {
    detection.observers.forEach((observation) => {
      map.set(observation.droneId, [...(map.get(observation.droneId) ?? []), { detection, observation }])
    })
    return map
  }, new Map<string, FeedHit[]>())
}

export interface RankedFeed {
  readonly drone: DroneTelemetry
  readonly hits: readonly FeedHit[]
  readonly worst: SeverityLevel | null
  readonly hasAlert: boolean
}

const worstOf = (hits: readonly FeedHit[]): SeverityLevel | null =>
  hits.reduce<SeverityLevel | null>(
    (w, h) => (w === null || SEVERITY_RANK[h.detection.severity] < SEVERITY_RANK[w] ? h.detection.severity : w),
    null,
  )

/**
 * Management by exception for video: feeds that see something float to the top
 * (worst severity, then most confident), then drones with health alerts, then the rest.
 */
export function rankFeeds(
  drones: readonly DroneTelemetry[],
  detections: readonly Detection[],
  alerts: readonly Alert[],
): readonly RankedFeed[] {
  const hits = hitsByDrone(detections)
  const alerted = new Set(alerts.map((a) => a.droneId))
  const score = (f: RankedFeed): number =>
    (f.worst === null ? 30 : SEVERITY_RANK[f.worst] * 10) -
    Math.max(0, ...f.hits.map((h) => h.observation.confidence)) +
    (f.worst === null && f.hasAlert ? -5 : 0)
  return drones
    // A real drone's camera keeps sending after it lands. A simulated spare on its pad has nothing to show.
    .filter((d) => d.role !== 'reserve' || d.link !== undefined)
    .map((drone): RankedFeed => {
      const h = hits.get(drone.id) ?? []
      return { drone, hits: h, worst: worstOf(h), hasAlert: alerted.has(drone.id) }
    })
    .sort((a, b) => score(a) - score(b) || a.drone.id.localeCompare(b.drone.id))
}

export const formatConfidence = (c: number): string => `${Math.round(c * 100)}%`

export const formatAge = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

export const corroborationText = (d: Detection): string =>
  d.corroboration === 'swarm'
    ? `Swarm-verified · ${d.confirmedBy.length} drones`
    : `Single source · ${d.confirmedBy[0] ?? 'unknown'}`

/** Local ground-plane metres east/north of `base`. Accurate within a few km. */
export function toLocalMeters(base: GeoPosition, p: { lat: number; lon: number }): { x: number; y: number } {
  const DEG = Math.PI / 180
  const R = 6_378_137
  return { x: (p.lon - base.lon) * DEG * R * Math.cos(base.lat * DEG), y: (p.lat - base.lat) * DEG * R }
}

export const formatAttribute = (value: string | number): string =>
  typeof value === 'number' ? String(Number(value.toFixed(2))) : value

/** Short face-recognition result for tags: "WL-0042 91%" or "no match". */
export const faceTag = (f: FaceResult): string =>
  f.status === 'match'
    ? `${f.review === 'rejected' ? 'not ' : ''}${f.subjectId ?? 'match'} ${formatConfidence(f.similarity)}${f.review === 'pending' ? ' ?' : ''}`
    : 'no match'

/** Until a person has checked it, a match is only a possibility. */
const MATCH_WORDS = { pending: 'Possible watchlist match', confirmed: 'Confirmed watchlist match', rejected: 'Ruled out by operator:' } as const

/** Full sentence for lists and events. */
export const faceText = (f: FaceResult): string =>
  f.status === 'match'
    ? `${f.review ? MATCH_WORDS[f.review] : 'Watchlist match'}${f.subjectId ? ` ${f.subjectId}` : ''}${f.list ? ` (${f.list})` : ''}, ${formatConfidence(f.similarity)} similar, seen by ${f.droneId}`
    : `Face checked by ${f.droneId}: no watchlist match (score ${formatConfidence(f.similarity)})`
