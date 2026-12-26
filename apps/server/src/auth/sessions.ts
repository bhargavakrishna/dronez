import { createHash, randomBytes } from 'node:crypto'
import type { Operator } from '@dronez/contract'
import type { Db } from '../db/db'
import { verifyPassword } from './password'

/** Who is asking: resolved from the session on every request, never from anything the client sends. */
export interface Principal {
  readonly tenantId: string
  readonly operator: Operator
  /** null = may see every site of the tenant. */
  readonly centerId: string | null
  readonly centerName: string | null
  readonly expiresAt: number
  readonly tokenHash: string
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
export const newToken = (): string => randomBytes(32).toString('base64url')

interface UserRow {
  readonly username: string
  readonly display_name: string
  readonly role: Operator['role']
  readonly password_hash: string
}

export interface Auth {
  login(tenantId: string, username: string, password: string): Promise<{ token: string; principal: Principal } | null>
  resolve(tokenHash: string): Promise<Principal | null>
  logout(tokenHash: string): Promise<void>
}

/** Sessions live in the database as hashes: any server node can check them, a leaked table cannot be replayed. */
export function createAuth(db: Db, ttlMs: number): Auth {
  async function resolve(tokenHash: string): Promise<Principal | null> {
    const [r] = await db.system((q) =>
      q<UserRow & { tenant_id: string; center_id: string | null; center_name: string | null; expires_at: Date }>(
        `SELECT s.tenant_id, s.expires_at, u.username, u.display_name, u.role, u.center_id, c.name AS center_name
           FROM sessions s
           JOIN users u USING (tenant_id, username)
           JOIN tenants t ON t.id = s.tenant_id
           LEFT JOIN command_centers c ON c.tenant_id = u.tenant_id AND c.id = u.center_id
          WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.disabled AND NOT t.disabled`,
        [tokenHash],
      ),
    )
    if (!r) return null
    return {
      tenantId: r.tenant_id,
      operator: { username: r.username, displayName: r.display_name, role: r.role },
      centerId: r.center_id,
      centerName: r.center_name,
      expiresAt: r.expires_at.getTime(),
      tokenHash,
    }
  }

  return {
    resolve,
    async login(tenantId, username, password) {
      const [user] = await db.system((q) =>
        q<UserRow>(
          `SELECT u.* FROM users u JOIN tenants t ON t.id = u.tenant_id
            WHERE u.tenant_id = $1 AND u.username = $2 AND NOT u.disabled AND NOT t.disabled`,
          [tenantId, username],
        ),
      )
      if (!(await verifyPassword(password, user?.password_hash ?? null))) return null
      const token = newToken()
      const tokenHash = hashToken(token)
      await db.system((q) =>
        q('INSERT INTO sessions (token_hash, tenant_id, username, expires_at) VALUES ($1, $2, $3, $4)', [
          tokenHash, tenantId, username, new Date(Date.now() + ttlMs),
        ]),
      )
      const principal = await resolve(tokenHash)
      return principal ? { token, principal } : null
    },
    async logout(tokenHash) {
      await db.system((q) => q('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]))
    },
  }
}
