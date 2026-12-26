import { readFileSync } from 'node:fs'
import { operatorSchema, type Operator } from '@dronez/contract'
import { z } from 'zod'
import { DUMMY_HASH, PASSWORD_HASH_PATTERN, verifyPassword } from './password'

const operatorRecordSchema = operatorSchema.extend({
  passwordHash: z.string().regex(PASSWORD_HASH_PATTERN, 'must be produced by `npm run hash-password`'),
})

export const operatorsFileSchema = z
  .array(operatorRecordSchema)
  .min(1)
  .max(1000)
  .refine((list) => new Set(list.map((o) => o.username)).size === list.length, 'usernames must be unique')

export type OperatorRecord = z.infer<typeof operatorRecordSchema>

export interface OperatorDirectory {
  /** The operator when the credentials match, otherwise null. Same cost either way. */
  authenticate(username: string, password: string): Operator | null
}

export function createOperatorDirectory(records: readonly OperatorRecord[]): OperatorDirectory {
  const byName = new Map(records.map((r) => [r.username, r]))
  return {
    authenticate(username, password) {
      const record = byName.get(username)
      const ok = verifyPassword(password, record?.passwordHash ?? DUMMY_HASH)
      if (!record || !ok) return null
      return { username: record.username, displayName: record.displayName, role: record.role }
    },
  }
}

export function loadOperatorsFile(path: string): readonly OperatorRecord[] {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read operators file ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error(`Operators file ${path} is not valid JSON`)
  }
  const parsed = operatorsFileSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Operators file ${path} is invalid: ${issues}`)
  }
  return parsed.data
}
