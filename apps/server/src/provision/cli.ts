/**
 * npm run provision -w @dronez/server -- apply tenant.json
 * npm run provision -w @dronez/server -- drone-key <tenant> <drone>      prints a new key once
 * npm run provision -w @dronez/server -- revoke-drone <tenant> <drone>
 * npm run -s provision -w @dronez/server -- hash-password                password on stdin
 */
import { readFile } from 'node:fs/promises'
import { text } from 'node:stream/consumers'
import { hashPassword } from '../auth/password'
import { loadConfig, openDatabase } from '../config'
import { applyTenant, assertNoDemoSecrets, newDeviceKey, setDroneKey, tenantFileSchema, type TenantFile } from './provision'

const print = (line: string): boolean => process.stdout.write(`${line}\n`)

async function main([command, a = '', b = '']: readonly string[]): Promise<void> {
  if (command === 'hash-password') {
    const password = (await text(process.stdin)).replace(/\r?\n$/, '')
    if (password.length < 12) throw new Error('Password must be at least 12 characters')
    return void print(await hashPassword(password))
  }
  if (!['apply', 'drone-key', 'revoke-drone'].includes(command ?? '')) {
    throw new Error('Usage: provision apply <file> | drone-key <tenant> <drone> | revoke-drone <tenant> <drone> | hash-password')
  }
  const config = loadConfig(process.env)
  if (!config.database) throw new Error('Set DATABASE_URL and DATABASE_ADMIN_URL first: the embedded database belongs to the running dev server')
  const db = await openDatabase(config)
  try {
    if (command === 'apply') {
      const file = JSON.parse(await readFile(a, 'utf8')) as TenantFile
      assertNoDemoSecrets(tenantFileSchema.parse(file))
      await applyTenant(db, file)
      print('Applied')
    } else {
      const key = command === 'drone-key' ? newDeviceKey() : null
      await setDroneKey(db, a, b, key)
      print(key ?? 'Revoked')
    }
  } finally {
    await db.close()
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
