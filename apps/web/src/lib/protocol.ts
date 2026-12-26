import { serverMessageSchema, type ServerMessage } from '@dronez/contract'

/**
 * Validates every inbound frame against the shared contract. A bad frame is dropped
 * rather than crashing the console: the next snapshot will arrive within 100 ms.
 */
export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== 'string') return null
  try {
    const result = serverMessageSchema.safeParse(JSON.parse(raw))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

const BASE_DELAY_MS = 500
const MAX_DELAY_MS = 5000

/** Exponential back-off for reconnect attempts, capped so the console recovers quickly. */
export const reconnectDelayMs = (attempt: number): number =>
  Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt))
