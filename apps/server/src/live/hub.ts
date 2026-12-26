import type { GeoPosition, ReviewStatus, Sighting, SnapshotMessage } from '@dronez/contract'
import type { Db } from '../db/db'
import { siteStates, type SiteRow } from '../tenancy/sites'
import { channels, type Bus } from './bus'
import { readSteering } from './steering'
import { composeSnapshot, DEFAULT_CONSTRAINTS, type DroneState, type SiteEvent, type Steering } from './state'

/** One site's live picture on this node, shared by every console here that is watching it. */
export interface SiteHub {
  readonly site: SiteRow
  snapshot(now?: number): SnapshotMessage
  states(): readonly DroneState[]
  onSighting(listener: (s: Sighting) => void): () => void
  /** Resolves with the drone's error, null for success, or a timeout message. Call before sending. */
  awaitAck(commandId: string, timeoutMs: number): Promise<string | null>
}

export interface Hubs {
  acquire(tenantId: string, site: SiteRow): Promise<{ readonly hub: SiteHub; release(): void }>
}

const MAX_REVIEWS = 500
export const ACK_TIMEOUT_MESSAGE = 'The drone did not confirm the command. Check its link before trying again.'

async function openHub(db: Db, bus: Bus, tenantId: string, site: SiteRow) {
  const states = new Map<string, DroneState>()
  const reviews = new Map<string, ReviewStatus>()
  const sightingListeners = new Set<(s: Sighting) => void>()
  const acks = new Map<string, (error: string | null) => void>()
  const base: GeoPosition = { lat: site.lat, lon: site.lon, alt: 0 }
  let steering: Steering | null = null

  const accept = (next: DroneState): void => {
    const current = states.get(next.droneId)
    if (current && (next.epoch < current.epoch || (next.epoch === current.epoch && next.at < current.at))) return
    states.set(next.droneId, next)
  }
  const handle = (event: SiteEvent): void => {
    if (event.kind === 'state') return accept(event.state)
    if (event.kind === 'steering') return void (steering = event)
    if (event.kind === 'ack') return acks.get(event.id)?.(event.error)
    if (reviews.size >= MAX_REVIEWS) reviews.delete(reviews.keys().next().value!)
    reviews.set(event.sighting.id, event.sighting.status)
    sightingListeners.forEach((l) => l(event.sighting))
  }

  // Subscribe first, then load: nothing published in between is missed.
  const unsubscribe = await bus.subscribe(channels.site(tenantId, site.id), (p) =>
    handle(JSON.parse(p.toString()) as SiteEvent),
  )
  try {
    await db.tenant(tenantId, async (q) => {
      ;(await siteStates(q, site.id)).forEach(accept)
      const stored = await readSteering(q, site.id)
      steering ??= stored
      const recent = await q<{ id: string; status: ReviewStatus }>(
        `SELECT id, status FROM sightings WHERE site_id = $1 AND last_seen > now() - interval '15 minutes'`,
        [site.id],
      )
      recent.forEach((r) => !reviews.has(r.id) && reviews.set(r.id, r.status))
    })
  } catch (error) {
    unsubscribe()
    throw error
  }

  const hub: SiteHub = {
    site,
    states: () => [...states.values()],
    snapshot: (now = Date.now()) =>
      composeSnapshot({ base, states: [...states.values()], constraints: steering?.constraints ?? DEFAULT_CONSTRAINTS, target: steering?.target ?? null, reviews, now }),
    onSighting(listener) {
      sightingListeners.add(listener)
      return () => void sightingListeners.delete(listener)
    },
    awaitAck: (id, timeoutMs) =>
      new Promise((resolve) => {
        const finish = (error: string | null): void => {
          clearTimeout(timer)
          acks.delete(id)
          resolve(error)
        }
        const timer = setTimeout(() => finish(ACK_TIMEOUT_MESSAGE), timeoutMs)
        acks.set(id, finish)
      }),
  }
  return { hub, close: unsubscribe }
}

export function createHubs(db: Db, bus: Bus): Hubs {
  type Entry = { users: number; readonly opened: ReturnType<typeof openHub> }
  const open = new Map<string, Entry>()
  return {
    async acquire(tenantId, site) {
      const key = `${tenantId}/${site.id}`
      const entry: Entry = open.get(key) ?? { users: 0, opened: openHub(db, bus, tenantId, site) }
      open.set(key, entry)
      entry.users += 1
      let released = false
      const release = (): void => {
        if (released) return
        released = true
        entry.users -= 1
        if (entry.users > 0) return
        if (open.get(key) === entry) open.delete(key)
        entry.opened.then((o) => o.close(), () => undefined)
      }
      try {
        return { hub: (await entry.opened).hub, release }
      } catch (error) {
        release()
        throw error
      }
    },
  }
}
