import { mkdir } from 'node:fs/promises'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import pg from 'pg'
import { MIGRATIONS } from './schema'

// Row shapes are asserted by the caller, next to the SQL that produces them.
export type Query = <R = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => Promise<readonly R[]>

export interface Db {
  /** One transaction that can only see and change this tenant's rows. Use for everything a user does. */
  tenant<T>(tenantId: string, run: (q: Query) => Promise<T>): Promise<T>
  /** Bypasses tenant isolation: sign-in, session and device-key lookup, provisioning, retention only. */
  system<T>(run: (q: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const SET_TENANT = `SELECT set_config('app.tenant_id', $1, true)`
const MIGRATION_LOCK = 7_265_001

async function migrate(q: Query, exec: (sql: string) => Promise<unknown>): Promise<void> {
  await q('CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())')
  const done = new Set((await q<{ id: string }>('SELECT id FROM schema_migrations')).map((r) => r.id))
  for (const m of MIGRATIONS.filter((x) => !done.has(x.id))) {
    await exec(m.sql)
    await q('INSERT INTO schema_migrations (id) VALUES ($1)', [m.id])
  }
}

/** Embedded PostgreSQL for development and tests: same SQL, same row-level security, one process. */
export async function openEmbedded(dataDir?: string): Promise<Db> {
  if (dataDir) await mkdir(dataDir, { recursive: true })
  const lite = await PGlite.create({ ...(dataDir ? { dataDir } : {}), extensions: { vector } })
  const queryOf =
    (tx: Transaction): Query =>
    async <R>(sql: string, params: readonly unknown[] = []) =>
      (await tx.query<R>(sql, [...params])).rows
  await lite.transaction((tx) => migrate(queryOf(tx), (sql) => tx.exec(sql)))
  return {
    tenant: (tenantId, run) =>
      lite.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE dronez_app')
        await tx.query(SET_TENANT, [tenantId])
        return run(queryOf(tx))
      }),
    system: (run) => lite.transaction((tx) => run(queryOf(tx))),
    close: () => lite.close(),
  }
}

async function inTransaction<T>(pool: pg.Pool, run: (q: Query) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  const q: Query = async <R>(sql: string, params: readonly unknown[] = []) =>
    (await client.query(sql, [...params])).rows as R[]
  try {
    await client.query('BEGIN')
    const result = await run(q)
    await client.query('COMMIT')
    client.release()
    return result
  } catch (error) {
    // A connection that cannot roll back is destroyed, so no tenant setting can leak to the next user.
    await client.query('ROLLBACK').then(
      () => client.release(),
      () => client.release(true),
    )
    throw error
  }
}

/**
 * Two logins: `appUrl` must be an ordinary role that row-level security applies to; `adminUrl`
 * owns the tables. Even injected SQL on the request path cannot step outside its tenant.
 */
export async function openPostgres(appUrl: string, adminUrl: string): Promise<Db> {
  const options = { connectionTimeoutMillis: 5000, statement_timeout: 15_000 }
  const app = new pg.Pool({ ...options, connectionString: appUrl, max: 15 })
  const admin = new pg.Pool({ ...options, connectionString: adminUrl, max: 5 })
  // An idle connection dropping (database restart) must not crash the process; the pool reconnects.
  app.on('error', () => undefined)
  admin.on('error', () => undefined)
  try {
    await inTransaction(admin, async (q) => {
      await q('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK])
      await migrate(q, (sql) => q(sql))
    })
    const [role] = await inTransaction(app, (q) =>
      q<{ unsafe: boolean }>(
        `SELECT r.rolsuper OR r.rolbypassrls
             OR EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND pg_has_role(current_user, tableowner, 'MEMBER'))
             AS unsafe
           FROM pg_roles r WHERE r.rolname = current_user`,
      ),
    )
    if (role?.unsafe !== false) {
      throw new Error('DATABASE_URL must use a role that row-level security applies to (not the owner or a superuser)')
    }
  } catch (error) {
    await Promise.allSettled([app.end(), admin.end()])
    throw error
  }
  return {
    tenant: (tenantId, run) =>
      inTransaction(app, async (q) => {
        await q(SET_TENANT, [tenantId])
        return run(q)
      }),
    system: (run) => inTransaction(admin, run),
    close: async () => void (await Promise.all([app.end(), admin.end()])),
  }
}
