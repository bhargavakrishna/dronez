/** `npm run models -w @dronez/server`: fetches the two face models and verifies their checksums. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FACE_MODELS, MODELS_BASE_URL, modelsDir } from './models'

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

async function main(): Promise<void> {
  const dir = modelsDir()
  await mkdir(dir, { recursive: true })
  for (const m of Object.values(FACE_MODELS)) {
    const target = join(dir, m.file)
    const existing = await readFile(target).catch(() => null)
    if (existing && sha256(existing) === m.sha256) {
      process.stdout.write(`${m.file}: already present\n`)
      continue
    }
    const res = await fetch(`${MODELS_BASE_URL}/${m.path}`, { signal: AbortSignal.timeout(300_000) })
    if (!res.ok) throw new Error(`${m.file}: download failed (HTTP ${res.status})`)
    const bytes = Buffer.from(await res.arrayBuffer())
    if (sha256(bytes) !== m.sha256) throw new Error(`${m.file}: checksum mismatch, refusing to install it`)
    await writeFile(`${target}.part`, bytes)
    await rename(`${target}.part`, target)
    process.stdout.write(`${m.file}: installed (${m.license})\n`)
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
