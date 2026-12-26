/**
 * Prints a password hash for operators.json. Reads the password from stdin so it never
 * lands in shell history:  read -s PW && printf %s "$PW" | npm run -s hash-password -w @dronez/sim
 */
import { hashPassword } from './password'

const chunks: Buffer[] = []
process.stdin.on('data', (c: Buffer) => chunks.push(c))
process.stdin.on('end', () => {
  const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')
  if (password.length < 8) {
    process.stderr.write('Password must be at least 8 characters\n')
    process.exit(1)
  }
  process.stdout.write(`${hashPassword(password)}\n`)
})
