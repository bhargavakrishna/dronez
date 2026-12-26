import { randomBytes } from 'node:crypto'
import type { Operator } from '@dronez/contract'

export interface Session {
  readonly token: string
  readonly operator: Operator
  readonly expiresAt: number
}

export interface SessionStore {
  issue(operator: Operator): Session
  /** The live session for a token, or null when unknown, revoked or expired. */
  get(token: string): Session | null
  revoke(token: string): void
}

const MAX_SESSIONS = 10_000

/**
 * In-memory bearer sessions: 256-bit random tokens, absolute expiry. Restarting the server
 * signs everyone out, which is acceptable for a single-node console; use a shared store for HA.
 */
export function createSessionStore(ttlMs: number, now: () => number = Date.now): SessionStore {
  const sessions = new Map<string, Session>()

  const prune = (): void => {
    const t = now()
    sessions.forEach((s, k) => s.expiresAt <= t && sessions.delete(k))
  }

  return {
    issue(operator) {
      if (sessions.size >= MAX_SESSIONS) prune()
      const session = { token: randomBytes(32).toString('base64url'), operator, expiresAt: now() + ttlMs }
      sessions.set(session.token, session)
      return session
    },
    get(token) {
      const s = sessions.get(token)
      if (!s) return null
      if (s.expiresAt > now()) return s
      sessions.delete(token)
      return null
    },
    revoke(token) {
      sessions.delete(token)
    },
  }
}
