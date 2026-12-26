import type { Site } from '@dronez/contract'
import { vec3 } from '../math/vector'
import { DEFAULT_PERCEPTION, type PerceptionConfig } from '../perception/perception'
import { createEngine, type SwarmEngine } from '../swarm/engine'
import type { SimConfig } from '../swarm/swarm'
import type { SiteDefinition } from './sites'

export interface LiveSite {
  readonly definition: SiteDefinition
  readonly engine: SwarmEngine
  summary(): Site
}

export interface SiteRegistry {
  list(): readonly Site[]
  get(id: string): LiveSite | undefined
  stepAll(dt: number): void
}

export interface SiteTemplate {
  readonly commRangeM: number
  readonly intentHorizonS: number
  readonly stream?: SimConfig['stream']
  /** Global anomaly overrides (env); a site's own catalog wins over these. */
  readonly perception?: Partial<Pick<PerceptionConfig, 'spawnPerMin' | 'internalPerDronePerMin'>>
}

export function siteSimConfig(def: SiteDefinition, t: SiteTemplate): SimConfig {
  const m = def.mission
  return {
    origin: { lat: def.location.lat, lon: def.location.lon, alt: 0 },
    activeCount: m.activeDrones,
    reserveCount: m.reserveDrones,
    cruiseAltM: m.cruiseAltM,
    commRangeM: t.commRangeM,
    intentHorizonS: t.intentHorizonS,
    geofenceRadiusM: Math.max(1000, m.areaRadiusM * 3),
    initialFormation: m.formation,
    gimbal: { pitchDeg: m.gimbalPitchDeg, yawOffsetDeg: 0 },
    ...(t.stream ? { stream: t.stream } : {}),
  }
}

export function sitePerception(def: SiteDefinition, t: SiteTemplate): PerceptionConfig {
  const m = def.mission
  return {
    ...DEFAULT_PERCEPTION,
    catalog: m.ground,
    internalCatalog: m.internal,
    radiusM: m.areaRadiusM,
    scene: m.scene,
    ...(m.watchlist ? { watchlist: m.watchlist } : {}),
    objectCount: Math.round(Math.min(30, Math.max(8, m.areaRadiusM / 25))),
    seedNear: vec3(0, 120, 0),
    spawnPerMin: t.perception?.spawnPerMin ?? m.spawnPerMin,
    internalPerDronePerMin: t.perception?.internalPerDronePerMin ?? DEFAULT_PERCEPTION.internalPerDronePerMin,
  }
}

/** One independent simulated swarm per site. */
export function createSiteRegistry(
  defs: readonly SiteDefinition[],
  template: SiteTemplate,
  seed: number,
): SiteRegistry {
  const sites = new Map(
    defs.map((def, i): [string, LiveSite] => {
      const engine = createEngine(siteSimConfig(def, template), seed + i * 7919, sitePerception(def, template))
      return [
        def.id,
        {
          definition: def,
          engine,
          summary() {
            const snap = engine.snapshot()
            return {
              id: def.id,
              name: def.name,
              description: def.description,
              mission: { kind: def.mission.kind, label: def.mission.label },
              location: { ...def.location },
              activeDrones: snap.drones.filter((d) => d.role === 'active').length,
              reserveDrones: snap.drones.filter((d) => d.role === 'reserve').length,
              liveDetections: snap.detections.filter((d) => d.status === 'tracking').length,
              healthScore: snap.healthScore,
            }
          },
        },
      ]
    }),
  )
  return {
    list: () => [...sites.values()].map((s) => s.summary()),
    get: (id) => sites.get(id),
    stepAll: (dt) => sites.forEach((s) => s.engine.step(dt)),
  }
}
