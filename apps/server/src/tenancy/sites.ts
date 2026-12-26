import type { Site } from '@dronez/contract'
import type { Principal } from '../auth/sessions'
import type { Query } from '../db/db'
import { summarise, type DroneState } from '../live/state'

export interface SiteRow {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly mission_kind: string
  readonly mission_label: string
  readonly lat: number
  readonly lon: number
  readonly geofence_m: number
  readonly face_recognition: boolean
}

/**
 * THE site access rule: a user's command centre must have been granted the site. Row-level
 * security keeps tenants apart; this keeps centres inside one tenant apart. $1 = centre or null.
 */
export const SITE_VISIBLE = `($1::text IS NULL OR EXISTS (
  SELECT FROM center_sites g WHERE g.site_id = s.id AND g.center_id = $1))`

export async function findSite(q: Query, p: Principal, siteId: string): Promise<SiteRow | null> {
  const [row] = await q<SiteRow>(`SELECT s.* FROM sites s WHERE ${SITE_VISIBLE} AND s.id = $2`, [p.centerId, siteId])
  return row ?? null
}

export async function siteStates(q: Query, siteId: string): Promise<readonly DroneState[]> {
  const rows = await q<{ last_state: DroneState }>(
    'SELECT last_state FROM drones WHERE site_id = $1 AND last_state IS NOT NULL ORDER BY id',
    [siteId],
  )
  return rows.map((r) => r.last_state)
}

export const toSite = (row: SiteRow, states: readonly DroneState[], now = Date.now()): Site => ({
  id: row.id,
  name: row.name,
  description: row.description,
  mission: { kind: row.mission_kind, label: row.mission_label },
  location: { lat: row.lat, lon: row.lon },
  ...summarise(states, now),
})

export async function listSites(q: Query, p: Principal): Promise<readonly Site[]> {
  const rows = await q<SiteRow & { states: readonly DroneState[] | null }>(
    `SELECT s.*, (SELECT jsonb_agg(d.last_state ORDER BY d.id) FROM drones d
                   WHERE d.site_id = s.id AND d.last_state IS NOT NULL) AS states
       FROM sites s WHERE ${SITE_VISIBLE} ORDER BY s.name`,
    [p.centerId],
  )
  return rows.map((r) => toSite(r, r.states ?? []))
}
