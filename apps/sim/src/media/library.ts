import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { mediaClipSchema, type MediaClip } from '@dronez/contract'
import { z } from 'zod'

/** A clip on disk. Only files named in the manifest are ever served. */
export interface LocalClip extends MediaClip {
  readonly path: string
  readonly sizeBytes: number
  readonly contentType: string
}

const manifestSchema = z
  .array(mediaClipSchema.extend({ file: z.string().regex(/^[\w.-]{1,80}\.(webm|mp4)$/) }))
  .max(100)
  .refine((l) => new Set(l.map((c) => c.id)).size === l.length, 'clip ids must be unique')

export const MANIFEST_FILE = 'media.json'

export interface LibraryResult {
  readonly clips: readonly LocalClip[]
  /** Manifest entries whose video file is not on disk (e.g. not downloaded yet). */
  readonly missing: readonly string[]
}

/** Reads `<dir>/media.json` and keeps the clips whose files exist. No manifest = no clips. */
export function loadMediaLibrary(dir: string): LibraryResult {
  const manifest = join(dir, MANIFEST_FILE)
  if (!existsSync(manifest)) return { clips: [], missing: [] }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(manifest, 'utf8'))
  } catch {
    throw new Error(`Media manifest ${manifest} is not valid JSON`)
  }
  const parsed = manifestSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Media manifest ${manifest} is invalid: ${issues}`)
  }
  const entries = parsed.data.map(({ file, ...clip }) => ({ clip, path: join(dir, file), file }))
  const present = entries.filter((e) => existsSync(e.path) && statSync(e.path).isFile())
  return {
    clips: present.map(({ clip, path, file }) => ({
      ...clip,
      path,
      sizeBytes: statSync(path).size,
      contentType: file.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
    })),
    missing: entries.filter((e) => !present.includes(e)).map((e) => e.file),
  }
}

/** Public view of a clip: never the file path. */
export const publicClip = ({ id, title, credit, license, sourceUrl }: LocalClip): MediaClip => ({
  id,
  title,
  credit,
  license,
  sourceUrl,
})
