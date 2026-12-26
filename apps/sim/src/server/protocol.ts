import { commandSchema, type Command } from '@dronez/contract'

export type ParseResult =
  { readonly ok: true; readonly command: Command } | { readonly ok: false; readonly error: string }

/** Parses and validates one inbound frame. Error text is generic: never echo raw input back. */
export function parseCommand(raw: string): ParseResult {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'Malformed JSON' }
  }
  const result = commandSchema.safeParse(json)
  return result.success ? { ok: true, command: result.data } : { ok: false, error: 'Invalid command' }
}

export const isAllowedOrigin = (origin: string | undefined, allowed: readonly string[]): boolean =>
  origin !== undefined && allowed.includes(origin)
