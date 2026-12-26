import type { DroneLocation } from '@dronez/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isOnline, type DroneState } from '../live/state'
import { findSite, listSites, SITE_VISIBLE } from '../tenancy/sites'
import { HttpError, parseBody, type RouteContext } from './app'

const trackQuery = z.object({ minutes: z.coerce.number().int().min(1).max(24 * 60).default(30) })

export function registerSiteRoutes(app: FastifyInstance, { db, require }: RouteContext): void {
  app.get('/api/sites', async (req) => {
    const p = await require(req)
    return { sites: await db.tenant(p.tenantId, (q) => listSites(q, p)) }
  })

  // The console asks for recorded clips; this server only has live cameras.
  app.get('/api/media', async (req) => {
    await require(req)
    return { clips: [] }
  })

  /** Every drone this user may see, across all their sites, with its latest position. */
  app.get('/api/locations', async (req) => {
    const p = await require(req)
    const rows = await db.tenant(p.tenantId, (q) =>
      q<{ site_id: string; last_state: DroneState }>(
        `SELECT d.site_id, d.last_state FROM drones d JOIN sites s ON s.tenant_id = d.tenant_id AND s.id = d.site_id
          WHERE d.last_state IS NOT NULL AND ${SITE_VISIBLE} ORDER BY d.site_id, d.id`,
        [p.centerId],
      ),
    )
    const now = Date.now()
    return {
      drones: rows.map(({ site_id, last_state: s }): DroneLocation => ({
        siteId: site_id, droneId: s.droneId, online: isOnline(s, now), lastSeenAt: s.at,
        position: s.telemetry.position, headingDeg: s.telemetry.headingDeg, battery: s.telemetry.battery,
      })),
    }
  })

  app.get<{ Params: { site: string; drone: string } }>('/api/sites/:site/drones/:drone/track', async (req) => {
    const p = await require(req)
    const { minutes } = parseBody(trackQuery, req.query)
    return db.tenant(p.tenantId, async (q) => {
      if (!(await findSite(q, p, req.params.site))) throw new HttpError(404, 'Unknown site')
      const rows = await q<{ at: Date; lat: number; lon: number; alt: number }>(
        `SELECT at, lat, lon, alt FROM (
           SELECT * FROM track_points WHERE site_id = $1 AND drone_id = $2 AND at > now() - make_interval(mins => $3)
           ORDER BY at DESC LIMIT 5000) t ORDER BY at`,
        [req.params.site, req.params.drone, minutes],
      )
      return { points: rows.map((r) => ({ ...r, at: r.at.getTime() })) }
    })
  })

  app.get('/api/audit', async (req) => {
    const p = await require(req, 'admin')
    const entries = await db.tenant(p.tenantId, (q) =>
      q('SELECT at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT 200'),
    )
    return { entries }
  })
}
