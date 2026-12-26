import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openEmbedded, openPostgres, type Db } from './db/db'
import { MIGRATIONS } from './db/schema'
import { seedDemo } from './provision/demo'

/**
 * Runs on the embedded database always, and on a real PostgreSQL server too when
 * TEST_DATABASE_URL / TEST_DATABASE_ADMIN_URL point at a throwaway one.
 */
const { TEST_DATABASE_URL: appUrl, TEST_DATABASE_ADMIN_URL: adminUrl } = process.env
const engines: [string, () => Promise<Db>][] = [
  ['embedded', () => openEmbedded()],
  ...(appUrl && adminUrl ? [['postgres', () => openPostgres(appUrl, adminUrl)] as [string, () => Promise<Db>]] : []),
]

describe.each(engines)('tenant isolation in the database (%s)', (_name, open) => {
  let db: Db
  beforeAll(async () => {
    db = await open()
    await seedDemo(db)
  })
  afterAll(() => db.close())

  it('every table with a tenant_id is protected, except the two pre-sign-in ones', async () => {
    const open = await db.system((q) =>
      q<{ name: string }>(`SELECT c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
        WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND NOT c.relrowsecurity`),
    )
    expect(open.map((r) => r.name)).toEqual(['sessions'])
    await expect(db.tenant('demo', (q) => q('SELECT * FROM sessions'))).rejects.toThrow(/permission denied/)
    await expect(db.tenant('demo', (q) => q('SELECT * FROM tenants'))).rejects.toThrow(/permission denied/)
  })

  it('shows a tenant only its own rows, and nothing when no tenant is set', async () => {
    const ids = (tenant: string) => db.tenant(tenant, async (q) => (await q<{ id: string }>('SELECT id FROM sites ORDER BY id')).map((r) => r.id))
    expect(await ids('demo')).toEqual(['blr-perimeter', 'hosur-wh7'])
    expect(await ids('acme')).toEqual(['acme-yard'])
    expect(await ids('')).toEqual([])
  })

  it('refuses writes into, and changes to, another tenant', async () => {
    const insert = `INSERT INTO audit_log (tenant_id, actor, action) VALUES ('acme', 'x', 'y')`
    await expect(db.tenant('demo', (q) => q(insert))).rejects.toThrow(/row-level security/)
    const changed = await db.tenant('acme', (q) => q(`UPDATE drones SET epoch = 99 WHERE id = 'UAV-01' RETURNING id`))
    expect(changed).toEqual([])
  })

  it('does not let the application rewrite the audit log', async () => {
    await expect(db.tenant('demo', (q) => q('DELETE FROM audit_log'))).rejects.toThrow(/permission denied/)
    await expect(db.tenant('demo', (q) => q(`UPDATE audit_log SET actor = 'x'`))).rejects.toThrow(/permission denied/)
  })

  it('records each migration once', async () => {
    const rows = await db.system((q) => q('SELECT id FROM schema_migrations'))
    expect(rows).toHaveLength(MIGRATIONS.length)
  })
})

describe.runIf(adminUrl)('database roles', () => {
  it('refuses to start when the request path would connect as the owner', async () => {
    await expect(openPostgres(adminUrl!, adminUrl!)).rejects.toThrow(/row-level security/)
  })
})
