import { DRONE_ID_PATTERN, operatorRoleSchema } from '@dronez/contract'
import { z } from 'zod'
import { hashToken, newToken } from '../auth/sessions'
import { PASSWORD_HASH_PATTERN } from '../auth/password'
import type { Db, Query } from '../db/db'
import { audit } from '../tenancy/audit'

export const DEMO_PASSWORD_HASH = 'scrypt:16384:8:1:e7658r6SlOAOppGtxRnWZQ==:6v9Cs0OrXEwSuQ3GfJo39SSCv/flH/qlsmOerIY6CEc='

const id = z.string().regex(/^[a-z0-9-]{2,40}$/)
const name = z.string().min(1).max(80)

/** One organisation, described as a file: reviewable, repeatable, and never exposed as a web API. */
export const tenantFileSchema = z.object({
  id,
  name,
  /** Send match pictures to the OpenRouter vision model for a quality check. */
  aiAssist: z.boolean().default(false),
  sightingRetentionDays: z.number().int().min(1).max(365).default(30),
  trackRetentionDays: z.number().int().min(1).max(365).default(30),
  watchlists: z.array(z.object({ id, name: z.string().min(1).max(32).regex(/^[\p{L}\p{N} _.,:;()#%/+-]+$/u) })).default([]),
  sites: z.array(
    z.object({
      id, name,
      description: z.string().max(240).default(''),
      mission: z.object({ kind: id, label: z.string().min(1).max(60) }),
      lat: z.number().min(-85).max(85),
      lon: z.number().min(-180).max(180),
      geofenceM: z.number().int().min(50).max(50_000).default(2000),
      faceRecognition: z.boolean().default(false),
      watchlists: z.array(id).default([]),
      drones: z.array(z.string().regex(DRONE_ID_PATTERN)).default([]),
    }),
  ),
  commandCenters: z.array(z.object({ id, name, sites: z.array(id) })).default([]),
  users: z.array(
    z.object({
      username: z.string().regex(/^[a-z0-9._-]{2,64}$/),
      displayName: name,
      role: operatorRoleSchema,
      passwordHash: z.string().regex(PASSWORD_HASH_PATTERN),
      /** Leave out for staff who may see every site. */
      commandCenter: id.optional(),
      disabled: z.boolean().default(false),
    }).refine((u) => u.role !== 'admin' || !u.commandCenter, {
      message: 'An admin manages the whole organisation and cannot belong to one command centre',
    }),
  ),
})
export type TenantFile = z.input<typeof tenantFileSchema>

/** The demo password is published in this repository. The provisioning tool refuses to install it. */
export function assertNoDemoSecrets(file: TenantFile): void {
  const user = file.users.find((u) => u.passwordHash === DEMO_PASSWORD_HASH)
  if (user) throw new Error(`User "${user.username}" has the public demo password. Make a new one with: provision hash-password`)
}

async function applySites(q: Query, t: z.output<typeof tenantFileSchema>): Promise<void> {
  for (const w of t.watchlists) {
    await q(`INSERT INTO watchlists VALUES ($1, $2, $3) ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name`, [t.id, w.id, w.name])
  }
  for (const s of t.sites) {
    await q(
      `INSERT INTO sites VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name, description = excluded.description,
         mission_kind = excluded.mission_kind, mission_label = excluded.mission_label, lat = excluded.lat, lon = excluded.lon,
         geofence_m = excluded.geofence_m, face_recognition = excluded.face_recognition`,
      [t.id, s.id, s.name, s.description, s.mission.kind, s.mission.label, s.lat, s.lon, s.geofenceM, s.faceRecognition],
    )
    await q('DELETE FROM site_watchlists WHERE tenant_id = $1 AND site_id = $2', [t.id, s.id])
    for (const w of s.watchlists) await q('INSERT INTO site_watchlists VALUES ($1, $2, $3)', [t.id, s.id, w])
    for (const d of s.drones) {
      await q(
        `INSERT INTO drones (tenant_id, id, site_id) VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, id) DO UPDATE SET site_id = excluded.site_id`,
        [t.id, d, s.id],
      )
    }
  }
}

/** Creates or updates a tenant. Things missing from the file are left alone, not deleted. */
export async function applyTenant(db: Db, input: TenantFile): Promise<void> {
  const t = tenantFileSchema.parse(input)
  await db.system(async (q) => {
    await q(
      `INSERT INTO tenants (id, name, ai_assist, sighting_retention_days, track_retention_days) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, ai_assist = excluded.ai_assist,
         sighting_retention_days = excluded.sighting_retention_days, track_retention_days = excluded.track_retention_days`,
      [t.id, t.name, t.aiAssist, t.sightingRetentionDays, t.trackRetentionDays],
    )
    await applySites(q, t)
    for (const c of t.commandCenters) {
      await q(`INSERT INTO command_centers VALUES ($1, $2, $3) ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name`, [t.id, c.id, c.name])
      await q('DELETE FROM center_sites WHERE tenant_id = $1 AND center_id = $2', [t.id, c.id])
      for (const s of c.sites) await q('INSERT INTO center_sites VALUES ($1, $2, $3)', [t.id, c.id, s])
    }
    for (const u of t.users) {
      await q(
        `INSERT INTO users VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id, username) DO UPDATE SET display_name = excluded.display_name, role = excluded.role,
           password_hash = excluded.password_hash, center_id = excluded.center_id, disabled = excluded.disabled`,
        [t.id, u.username, u.displayName, u.role, u.passwordHash, u.commandCenter ?? null, u.disabled],
      )
    }
    await audit(q, t.id, 'provisioning', 'tenant_applied')
  })
}

export const newDeviceKey = (): string => `dz_${newToken()}`

/** Installs a key (replacing any old one, which stops working within a second), or revokes with null. */
export async function setDroneKey(db: Db, tenantId: string, droneId: string, key: string | null): Promise<void> {
  await db.system(async (q) => {
    const rows = await q('UPDATE drones SET key_hash = $3 WHERE tenant_id = $1 AND id = $2 RETURNING id', [
      tenantId, droneId, key && hashToken(key),
    ])
    if (rows.length === 0) throw new Error(`No drone ${droneId} in ${tenantId}`)
    await audit(q, tenantId, 'provisioning', key ? 'drone_key_issued' : 'drone_key_revoked', { droneId })
  })
}
