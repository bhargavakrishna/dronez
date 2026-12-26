import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/** scrypt parameters (OWASP baseline). Stored with the hash so they can be raised later. */
const N = 16_384
const R = 8
const P = 1
const KEY_LEN = 32

/** Returns `scrypt:N:r:p:<salt b64>:<hash b64>`. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, KEY_LEN, { N, r: R, p: P })
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join(':')
}

export const PASSWORD_HASH_PATTERN = /^scrypt:\d+:\d+:\d+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/

/** Constant-time check. Malformed stored hashes simply fail. */
export function verifyPassword(password: string, stored: string): boolean {
  if (!PASSWORD_HASH_PATTERN.test(stored)) return false
  const [, n, r, p, saltB64, hashB64] = stored.split(':')
  const expected = Buffer.from(hashB64!, 'base64')
  try {
    const actual = scryptSync(password, Buffer.from(saltB64!, 'base64'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    })
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/** Burned on unknown usernames so response time does not reveal which accounts exist. */
export const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'))
