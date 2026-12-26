import type { SeverityLevel } from '@dronez/contract'

/**
 * What the simulated perception stack can find. Pure data: add any label/sensor here and
 * it flows end-to-end. A real deployment replaces this whole module with model output.
 */
export interface AnomalyProfile {
  readonly label: string
  readonly sensor: string
  readonly severity: SeverityLevel
  /** Physical extent on the ground, metres (drives box size). */
  readonly sizeM: number
  /** Wander speed; 0 = static. */
  readonly speedMps: number
  /** Base detector confidence at the centre of the frame. */
  readonly visibility: number
  readonly attributes?: Readonly<Record<string, string | number>>
}

export const DEFAULT_CATALOG: readonly AnomalyProfile[] = [
  { label: 'person', sensor: 'eo', severity: 'warning', sizeM: 2, speedMps: 1.2, visibility: 0.9 },
  { label: 'vehicle', sensor: 'eo', severity: 'info', sizeM: 5, speedMps: 5, visibility: 0.95 },
  {
    label: 'heat signature',
    sensor: 'thermal',
    severity: 'critical',
    sizeM: 6,
    speedMps: 0,
    visibility: 0.85,
    attributes: { tempC: 182 },
  },
  { label: 'smoke plume', sensor: 'eo', severity: 'critical', sizeM: 12, speedMps: 0.4, visibility: 0.8 },
  {
    label: 'structural crack',
    sensor: 'lidar',
    severity: 'warning',
    sizeM: 3,
    speedMps: 0,
    visibility: 0.7,
    attributes: { lengthM: 2.4 },
  },
  {
    label: 'RF emitter',
    sensor: 'rf',
    severity: 'warning',
    sizeM: 1,
    speedMps: 0,
    visibility: 0.75,
    attributes: { band: '2.4 GHz' },
  },
  { label: 'debris', sensor: 'eo', severity: 'info', sizeM: 4, speedMps: 0, visibility: 0.7 },
]

/** Sensors with no image plane report without a bounding box. */
export const NON_IMAGING_SENSORS: ReadonlySet<string> = new Set(['rf', 'acoustic', 'telemetry'])

/** Anomalies an on-board model raises about the drone itself: no image, no ground position. */
export interface InternalAnomalyProfile {
  readonly label: string
  readonly sensor: string
  readonly severity: SeverityLevel
  /** How long the condition lasts once raised, seconds. */
  readonly durationS: readonly [number, number]
  readonly confidence: readonly [number, number]
  /** Numeric attributes drawn uniformly from [min, max] when raised. */
  readonly ranges?: Readonly<Record<string, readonly [number, number]>>
}

export const DEFAULT_INTERNAL_CATALOG: readonly InternalAnomalyProfile[] = [
  {
    label: 'vibration anomaly',
    sensor: 'imu',
    severity: 'warning',
    durationS: [8, 25],
    confidence: [0.6, 0.95],
    ranges: { rmsG: [1.5, 4] },
  },
  {
    label: 'battery cell imbalance',
    sensor: 'bms',
    severity: 'warning',
    durationS: [15, 40],
    confidence: [0.7, 0.95],
    ranges: { deltaMv: [60, 220] },
  },
  {
    label: 'compass interference',
    sensor: 'magnetometer',
    severity: 'info',
    durationS: [5, 15],
    confidence: [0.5, 0.9],
    ranges: { deviationDeg: [8, 35] },
  },
  {
    label: 'payload overheat',
    sensor: 'telemetry',
    severity: 'critical',
    durationS: [10, 30],
    confidence: [0.75, 0.98],
    ranges: { tempC: [72, 95] },
  },
  {
    label: 'propeller imbalance',
    sensor: 'acoustic',
    severity: 'warning',
    durationS: [10, 30],
    confidence: [0.55, 0.9],
  },
]
