import type { Query } from '../db/db'

/** Same transaction as the action it records: an action that cannot be audited does not happen. */
export async function audit(q: Query, tenantId: string, actor: string, action: string, detail: object = {}): Promise<void> {
  await q('INSERT INTO audit_log (tenant_id, actor, action, detail) VALUES ($1, $2, $3, $4::jsonb)', [
    tenantId, actor, action, JSON.stringify(detail),
  ])
}
