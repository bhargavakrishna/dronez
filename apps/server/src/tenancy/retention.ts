import type { Db } from '../db/db'
import { logger } from '../logger'

const HOUR_MS = 3_600_000

/** Deletes everything past its keep-until date: expired people (and their sightings), old sightings, old tracks. */
export async function purgeExpired(db: Db): Promise<void> {
  await db.system(async (q) => {
    await q('DELETE FROM sessions WHERE expires_at < now()')
    await q('DELETE FROM video_tickets WHERE expires_at < now()')
    await q('DELETE FROM subjects WHERE expires_at < now()')
    await q(`DELETE FROM sightings s USING tenants t WHERE t.id = s.tenant_id
              AND s.last_seen < now() - make_interval(days => t.sighting_retention_days)`)
    await q(`DELETE FROM track_points p USING tenants t WHERE t.id = p.tenant_id
              AND p.at < now() - make_interval(days => t.track_retention_days)`)
  })
}

export function startRetention(db: Db): () => void {
  const run = (): void =>
    void purgeExpired(db).catch((e: unknown) =>
      logger.error('Retention purge failed', { error: e instanceof Error ? e.message : String(e) }),
    )
  run()
  const timer = setInterval(run, HOUR_MS)
  return () => clearInterval(timer)
}
