import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'

/** Same `scrypt:N:r:p:salt:hash` format as the simulator, but async so sign-ins never stall telemetry. */
const PARAMS = { N: 16_384, r: 8, p: 1 } as const
const KEY_LEN = 32

export const PASSWORD_HASH_PATTERN = /^scrypt:\d+:\d+:\d+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/

const derive = (password: string, salt: Buffer, length: number, o: ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scrypt(password, salt, length, { ...o, maxmem: 64 * 1024 * 1024 }, (e, key) => (e ? reject(e) : resolve(key))),
  )

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await derive(password, salt, KEY_LEN, PARAMS)
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), hash.toString('base64')].join(':')
}

const dummyHash = hashPassword(randomBytes(16).toString('hex'))

/** `stored` = null burns the same time, so response time does not reveal which accounts exist. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [, n, r, p, salt, hash] = (stored ?? (await dummyHash)).split(':')
  const expected = Buffer.from(hash ?? '', 'base64')
  if (expected.length !== KEY_LEN) return false
  try {
    const actual = await derive(password, Buffer.from(salt ?? '', 'base64'), KEY_LEN, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    })
    return timingSafeEqual(actual, expected) && stored !== null
  } catch {
    return false
  }
}
