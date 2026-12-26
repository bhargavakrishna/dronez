import { operatorSchema, type Operator } from '@dronez/contract'
import { z } from 'zod'

export interface StoredSession {
  readonly token: string
  readonly operator: Operator
  readonly expiresAt: number
  readonly siteId: string | null
}

const storedSchema = z.object({
  token: z.string().min(32).max(128),
  operator: operatorSchema,
  expiresAt: z.number(),
  siteId: z.string().nullable(),
})

const KEY = 'dronez.session'

/**
 * Session lives in sessionStorage: survives a reload, dies with the tab, never shared with
 * other tabs or written to disk long-term. The server still validates it on every call.
 */
export function loadSession(storage: Pick<Storage, 'getItem' | 'removeItem'>, now = Date.now()): StoredSession | null {
  try {
    const parsed = storedSchema.safeParse(JSON.parse(storage.getItem(KEY) ?? 'null'))
    if (parsed.success && parsed.data.expiresAt > now) return parsed.data
  } catch {
    // fall through: corrupt entry
  }
  storage.removeItem(KEY)
  return null
}

export const saveSession = (storage: Pick<Storage, 'setItem'>, s: StoredSession): void =>
  storage.setItem(KEY, JSON.stringify(s))

export const clearSession = (storage: Pick<Storage, 'removeItem'>): void => storage.removeItem(KEY)

export const ROLE_LABEL: Record<Operator['role'], string> = { viewer: 'Viewer', operator: 'Operator', admin: 'Admin' }

export const canCommand = (o: Operator): boolean => o.role !== 'viewer'
