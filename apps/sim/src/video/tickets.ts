import { randomBytes } from 'node:crypto'

/**
 * Short-lived, single-use stream tickets. <img>/<video> cannot send an Authorization header,
 * so the console trades its session for a ticket bound to one site and drone, valid briefly.
 */
export interface StreamTicket {
  readonly sessionToken: string
  readonly siteId: string
  readonly droneId: string
  readonly expiresAt: number
}

export interface TicketStore {
  issue(t: Omit<StreamTicket, 'expiresAt'>): { readonly ticket: string; readonly expiresAt: number }
  /** Consumes the ticket: a second redeem of the same value fails. */
  redeem(ticket: string): StreamTicket | null
}

const MAX_TICKETS = 5000

export function createTicketStore(ttlMs: number, now: () => number = Date.now): TicketStore {
  const tickets = new Map<string, StreamTicket>()
  return {
    issue(t) {
      if (tickets.size >= MAX_TICKETS) {
        const n = now()
        tickets.forEach((v, k) => v.expiresAt <= n && tickets.delete(k))
      }
      const ticket = randomBytes(24).toString('base64url')
      const expiresAt = now() + ttlMs
      tickets.set(ticket, { ...t, expiresAt })
      return { ticket, expiresAt }
    },
    redeem(ticket) {
      const t = tickets.get(ticket)
      tickets.delete(ticket)
      return t && t.expiresAt > now() ? t : null
    },
  }
}
