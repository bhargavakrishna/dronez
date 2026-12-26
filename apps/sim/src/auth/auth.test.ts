import { describe, expect, it } from 'vitest'
import { createOperatorDirectory, loadOperatorsFile, operatorsFileSchema } from './operators'
import { hashPassword, verifyPassword } from './password'
import { createSessionStore } from './sessions'

describe('password hashing', () => {
  it('verifies the right password only, with a fresh salt each time', () => {
    const h = hashPassword('s3cret-pass')
    expect(verifyPassword('s3cret-pass', h)).toBe(true)
    expect(verifyPassword('wrong', h)).toBe(false)
    expect(hashPassword('s3cret-pass')).not.toBe(h)
  })

  it('fails closed on malformed or tampered hashes', () => {
    expect(verifyPassword('x', 'plaintext')).toBe(false)
    expect(verifyPassword('x', 'scrypt:999999999999:8:1:AAAA:AAAA')).toBe(false)
  })
})

describe('operator directory', () => {
  const dir = createOperatorDirectory([{ username: 'ann', displayName: 'Ann', role: 'admin', passwordHash: hashPassword('pw-123456') }])

  it('returns the public operator on success and null otherwise', () => {
    expect(dir.authenticate('ann', 'pw-123456')).toEqual({ username: 'ann', displayName: 'Ann', role: 'admin' })
    expect(dir.authenticate('ann', 'bad')).toBeNull()
    expect(dir.authenticate('nobody', 'pw-123456')).toBeNull()
  })

  it('validates operator files', () => {
    const h = hashPassword('pw-123456')
    const op = { username: 'a1', displayName: 'A', role: 'operator', passwordHash: h }
    expect(operatorsFileSchema.safeParse([op, op]).success).toBe(false)
    expect(operatorsFileSchema.safeParse([{ ...op, passwordHash: 'plain' }]).success).toBe(false)
    expect(operatorsFileSchema.safeParse([op]).success).toBe(true)
  })

  it('loads the shipped example and explains missing files', () => {
    expect(loadOperatorsFile(new URL('../../operators.example.json', import.meta.url).pathname).length).toBe(3)
    expect(() => loadOperatorsFile('/nonexistent.json')).toThrow(/Cannot read operators file/)
  })
})

describe('session store', () => {
  it('issues unguessable tokens that expire and can be revoked', () => {
    let now = 0
    const store = createSessionStore(1000, () => now)
    const op = { username: 'a1', displayName: 'A', role: 'viewer' as const }
    const s = store.issue(op)
    expect(s.token.length).toBeGreaterThanOrEqual(43)
    expect(store.get(s.token)?.operator).toEqual(op)
    now = 1000
    expect(store.get(s.token)).toBeNull()
    const t = store.issue(op)
    store.revoke(t.token)
    expect(store.get(t.token)).toBeNull()
    expect(store.get('unknown')).toBeNull()
  })
})
