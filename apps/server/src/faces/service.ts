import type { Sighting } from '@dronez/contract'
import type { Db } from '../db/db'
import { channels, type Bus } from '../live/bus'
import type { SiteEvent } from '../live/state'
import { logger } from '../logger'
import type { FaceEngine } from './engine'
import type { Assessor } from './openrouter'
import { createFacePipeline, type FacePipeline, type FaceSettings } from './pipeline'
import { recordSighting, saveAssessment, searchGallery } from './store'

export interface FaceService {
  readonly engine: FaceEngine
  pipelineFor(drone: { tenantId: string; siteId: string; droneId: string; epoch: number }): FacePipeline
}

export const publishSighting = (bus: Bus, tenantId: string, sighting: Sighting): void =>
  bus.publish(channels.site(tenantId, sighting.siteId), JSON.stringify({ kind: 'sighting', sighting } satisfies SiteEvent))

export function createFaceService(
  db: Db, bus: Bus, engine: FaceEngine, settings: FaceSettings, assess: Assessor | null,
): FaceService {
  /** Runs after operators have been alerted, so a slow or failing AI provider never delays an alert. */
  async function addAssessment(tenantId: string, id: string, enhanced: Buffer): Promise<void> {
    if (!assess) return
    const [tenant] = await db.system((q) => q<{ ai_assist: boolean }>('SELECT ai_assist FROM tenants WHERE id = $1', [tenantId]))
    if (!tenant?.ai_assist) return
    const assessment = await assess(enhanced)
    const updated = await db.tenant(tenantId, (q) => saveAssessment(q, id, assessment))
    if (updated) publishSighting(bus, tenantId, updated)
  }

  return {
    engine,
    pipelineFor: (drone) =>
      createFacePipeline({
        engine,
        settings,
        droneId: drone.droneId,
        epoch: drone.epoch,
        search: (embedding) => db.tenant(drone.tenantId, (q) => searchGallery(q, drone.siteId, embedding)),
        async record(match) {
          const { sighting, created } = await recordSighting(db, drone, match)
          publishSighting(bus, drone.tenantId, sighting)
          if (created) {
            logger.info('Watchlist match needs review', { tenant: drone.tenantId, site: drone.siteId, sighting: sighting.id })
            addAssessment(drone.tenantId, sighting.id, match.enhanced).catch((error: unknown) =>
              logger.warn('Picture assessment failed', { error: error instanceof Error ? error.message : String(error) }),
            )
          }
          return sighting
        },
      }),
  }
}
