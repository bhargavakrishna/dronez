import { randomUUID } from 'node:crypto'
import type { Command, DeviceDownlink } from '@dronez/contract'
import type { Principal } from '../auth/sessions'
import type { Db } from '../db/db'
import { distanceM } from '../drones/geo'
import { audit } from '../tenancy/audit'
import { channels, type Bus } from './bus'
import type { SiteHub } from './hub'
import { logger } from '../logger'
import { isOnline, type SiteEvent } from './state'
import { saveSteering } from './steering'

/** Control stays with whoever commanded last, this long after their last command. */
const LEASE_SECONDS = 60
const COMMAND_TTL_MS = 3000
const ACK_TIMEOUT_MS = 5000

const SWARM_ONLY: Partial<Record<Command['type'], string>> = {
  set_formation: 'Formations need a swarm. This site flies individual drones.',
  swap_with_reserve: 'This site has no reserve drones to swap in.',
}

/** Drones a command goes to, or why it cannot be sent. */
function targetsOf(command: Command, hub: SiteHub, now: number): readonly string[] | string {
  const online = hub.states().filter((s) => isOnline(s, now)).map((s) => s.droneId)
  const wanted = 'droneId' in command ? command.droneId : undefined
  if (wanted !== undefined) return online.includes(wanted) ? [wanted] : `${wanted} is offline. The command was not sent.`
  if (online.length === 0) return 'No drone is online. The command was not sent.'
  if (command.type !== 'move_to') return online
  // Sending several drones to one point would fly them into each other.
  if (online.length > 1) return 'Moving several drones at once is not supported yet.'
  if (distanceM(hub.site, command.position) > hub.site.geofence_m) {
    return `Target is outside the ${(hub.site.geofence_m / 1000).toFixed(1)} km operating area`
  }
  return online
}

/**
 * Checks, leases, audits, sends and waits for the drone's own confirmation.
 * Returns the problem to show the operator, or null when the drone accepted it.
 */
export async function executeCommand(db: Db, bus: Bus, p: Principal, hub: SiteHub, command: Command): Promise<string | null> {
  if (p.operator.role === 'viewer') return 'View-only account: commands are disabled'
  const swarmOnly = SWARM_ONLY[command.type]
  if (swarmOnly) return swarmOnly
  const targets = targetsOf(command, hub, Date.now())
  if (typeof targets === 'string') return targets

  const who = `${p.operator.displayName}${p.centerName ? ` (${p.centerName})` : ''}`
  const refused = await db.tenant(p.tenantId, async (q) => {
    // Bringing a drone home is a safety action: anyone allowed to command may do it at any time.
    if (command.type !== 'return_to_base') {
      const held = await q(
        `INSERT INTO control_leases AS l (tenant_id, site_id, username, holder, expires_at)
         VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
         ON CONFLICT (tenant_id, site_id) DO UPDATE
            SET username = excluded.username, holder = excluded.holder, expires_at = excluded.expires_at
          WHERE l.username = excluded.username OR l.expires_at < now()
         RETURNING site_id`,
        [p.tenantId, hub.site.id, p.operator.username, who, LEASE_SECONDS],
      )
      if (held.length === 0) {
        const [lease] = await q<{ holder: string }>('SELECT holder FROM control_leases WHERE site_id = $1', [hub.site.id])
        return `${lease?.holder ?? 'Another operator'} is in control. Control frees up ${LEASE_SECONDS} s after their last command.`
      }
    }
    await audit(q, p.tenantId, p.operator.username, 'command', { site: hub.site.id, drones: targets, command })
    return null
  })
  if (refused) return refused

  const results = await Promise.all(
    targets.map((droneId) => {
      const id = randomUUID()
      const ack = hub.awaitAck(id, ACK_TIMEOUT_MS)
      const message: DeviceDownlink = { type: 'command', id, expiresAt: Date.now() + COMMAND_TTL_MS, command }
      bus.publish(channels.downlink(p.tenantId, droneId), JSON.stringify(message))
      return ack
    }),
  )
  const failed = results.find((r) => r !== null) ?? null
  if (failed) return failed
  try {
    const steering = await db.tenant(p.tenantId, (q) => saveSteering(q, hub.site.id, command))
    if (steering) bus.publish(channels.site(p.tenantId, hub.site.id), JSON.stringify({ kind: 'steering', ...steering } satisfies SiteEvent))
  } catch (error) {
    // The drone has already accepted: do not tell the operator that the command failed.
    logger.error('Site settings not stored', { site: hub.site.id, error: error instanceof Error ? error.message : String(error) })
  }
  return null
}
