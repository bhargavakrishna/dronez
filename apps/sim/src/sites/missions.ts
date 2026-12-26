import type { Formation } from '@dronez/contract'
import type { SceneKind } from '../video/scene'
import {
  DEFAULT_CATALOG,
  DEFAULT_INTERNAL_CATALOG,
  type AnomalyProfile,
  type InternalAnomalyProfile,
} from '../perception/catalog'

/**
 * A kind of work a swarm does. Everything mission-specific lives here as data: what the
 * AI looks for, how high and how spread out the drones fly, how big the area is.
 */
export interface MissionProfile {
  readonly kind: string
  readonly label: string
  readonly formation: Formation
  readonly cruiseAltM: number
  /** Area the anomalies live in, metres around the site origin. */
  readonly areaRadiusM: number
  readonly activeDrones: number
  readonly reserveDrones: number
  readonly spawnPerMin: number
  /** What the cameras look at (ground, scenery). */
  readonly scene: SceneKind
  /** Default camera tilt, degrees below the horizon: 90 = straight down, ~35 = oblique inspection. */
  readonly gimbalPitchDeg: number
  /** Watchlist faces are matched against; absent = no face recognition at this kind of site. */
  readonly watchlist?: string
  readonly ground: readonly AnomalyProfile[]
  readonly internal: readonly InternalAnomalyProfile[]
}

const g = (
  label: string,
  sensor: string,
  severity: AnomalyProfile['severity'],
  sizeM: number,
  speedMps = 0,
  visibility = 0.85,
  attributes?: AnomalyProfile['attributes'],
): AnomalyProfile => ({ label, sensor, severity, sizeM, speedMps, visibility, ...(attributes ? { attributes } : {}) })

export const MISSIONS: Readonly<Record<string, MissionProfile>> = {
  'perimeter-patrol': {
    kind: 'perimeter-patrol',
    label: 'Perimeter patrol',
    formation: 'ring',
    cruiseAltM: 45,
    areaRadiusM: 400,
    activeDrones: 10,
    reserveDrones: 3,
    spawnPerMin: 4,
    scene: 'terrain',
    gimbalPitchDeg: 50,
    watchlist: 'Trespass notice',
    ground: [
      g('intruder', 'thermal', 'critical', 2, 1.4, 0.9),
      g('unknown vehicle', 'eo', 'warning', 5, 5, 0.95),
      g('fence breach', 'eo', 'critical', 4, 0, 0.75, { segment: 'F-12' }),
      g('open gate', 'eo', 'warning', 6, 0, 0.85),
      g('loitering person', 'eo', 'warning', 2, 0.3, 0.8),
      g('unauthorised drone', 'rf', 'critical', 1, 6, 0.7, { band: '5.8 GHz' }),
    ],
    internal: DEFAULT_INTERNAL_CATALOG,
  },
  'warehouse-security': {
    kind: 'warehouse-security',
    label: 'Warehouse security',
    formation: 'grid',
    cruiseAltM: 18,
    areaRadiusM: 150,
    activeDrones: 8,
    reserveDrones: 2,
    spawnPerMin: 5,
    scene: 'yard',
    gimbalPitchDeg: 55,
    watchlist: 'Banned visitors',
    ground: [
      g('intruder', 'thermal', 'critical', 2, 1.2, 0.9),
      g('open dock door', 'eo', 'warning', 5, 0, 0.9, { dock: 'D-3' }),
      g('forklift in restricted zone', 'eo', 'warning', 3, 2, 0.9),
      g('smoke', 'eo', 'critical', 8, 0.3, 0.8),
      g('fallen pallet', 'lidar', 'warning', 2, 0, 0.75),
      g('unattended package', 'eo', 'warning', 1, 0, 0.7),
      g('thermal hotspot', 'thermal', 'critical', 2, 0, 0.85, { tempC: 96 }),
    ],
    internal: DEFAULT_INTERNAL_CATALOG,
  },
  'solar-inspection': {
    kind: 'solar-inspection',
    label: 'Solar farm inspection',
    formation: 'grid',
    cruiseAltM: 30,
    areaRadiusM: 350,
    activeDrones: 8,
    reserveDrones: 2,
    spawnPerMin: 3,
    scene: 'solar',
    gimbalPitchDeg: 90,
    ground: [
      g('panel hotspot', 'thermal', 'warning', 2, 0, 0.85, { deltaC: 18 }),
      g('cracked panel', 'eo', 'warning', 2, 0, 0.7),
      g('soiling', 'multispectral', 'info', 6, 0, 0.8),
      g('vegetation overgrowth', 'multispectral', 'info', 8, 0, 0.85),
      g('inverter overheating', 'thermal', 'critical', 3, 0, 0.9, { tempC: 88 }),
    ],
    internal: DEFAULT_INTERNAL_CATALOG,
  },
  'search-rescue': {
    kind: 'search-rescue',
    label: 'Search & rescue',
    formation: 'dispersion',
    cruiseAltM: 50,
    areaRadiusM: 600,
    activeDrones: 12,
    reserveDrones: 3,
    spawnPerMin: 2,
    scene: 'terrain',
    gimbalPitchDeg: 65,
    watchlist: 'Missing persons',
    ground: [
      g('person (stationary)', 'thermal', 'critical', 2, 0, 0.85),
      g('person (moving)', 'thermal', 'warning', 2, 1, 0.85),
      g('vehicle wreck', 'eo', 'critical', 5, 0, 0.8),
      g('signal mirror flash', 'eo', 'warning', 1, 0, 0.6),
      g('campfire smoke', 'eo', 'warning', 10, 0, 0.8),
      g('mobile phone signal', 'rf', 'info', 1, 0, 0.7),
    ],
    internal: DEFAULT_INTERNAL_CATALOG,
  },
  'parking-patrol': {
    kind: 'parking-patrol',
    label: 'Parking lot patrol',
    formation: 'grid',
    cruiseAltM: 22,
    areaRadiusM: 140,
    activeDrones: 6,
    reserveDrones: 2,
    spawnPerMin: 5,
    scene: 'parking',
    gimbalPitchDeg: 35,
    watchlist: 'Vehicle crime watchlist',
    ground: [
      g('vehicle in fire lane', 'eo', 'warning', 4.5, 0, 0.95, { zone: 'FL-2' }),
      g('abandoned vehicle', 'eo', 'info', 4.5, 0, 0.9, { days: 6 }),
      g('person trying car doors', 'eo', 'critical', 2, 0.5, 0.8),
      g('loitering person', 'thermal', 'warning', 2, 0.2, 0.85),
      g('vehicle fire', 'thermal', 'critical', 3, 0, 0.95, { tempC: 410 }),
      g('oil spill', 'multispectral', 'info', 3, 0, 0.75),
      g('wrong-way vehicle', 'eo', 'warning', 4.5, 3, 0.9),
    ],
    internal: DEFAULT_INTERNAL_CATALOG,
  },
  general: {
    kind: 'general',
    label: 'General surveillance',
    formation: 'v',
    cruiseAltM: 40,
    areaRadiusM: 450,
    activeDrones: 12,
    reserveDrones: 3,
    spawnPerMin: 4,
    scene: 'terrain',
    gimbalPitchDeg: 70,
    ground: DEFAULT_CATALOG,
    internal: DEFAULT_INTERNAL_CATALOG,
  },
}

export const MISSION_KINDS = Object.keys(MISSIONS)
