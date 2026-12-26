import { mediaListResponseSchema, mediaTicketResponseSchema } from '@dronez/contract'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createOperatorDirectory } from '../auth/operators'
import { hashPassword } from '../auth/password'
import { createSessionStore } from '../auth/sessions'
import { startServer, type RunningServer } from '../server/server'
import { parseRange } from '../server/media'
import { createSiteRegistry } from '../sites/registry'
import { DEFAULT_SITES } from '../sites/sites'
import { loadMediaLibrary } from './library'

const entry = {
  id: 'clip-a',
  title: 'Clip A',
  credit: 'Video: someone',
  license: 'CC BY 3.0',
  sourceUrl: 'https://example.org/a',
}
const BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256))

function libraryDir(manifest: unknown, files: Record<string, Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'dronez-media-'))
  writeFileSync(join(dir, 'media.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
  Object.entries(files).forEach(([name, data]) => writeFileSync(join(dir, name), data))
  return dir
}

describe('media library', () => {
  it('keeps clips whose files exist and reports the missing ones', () => {
    const dir = libraryDir(
      [
        { ...entry, file: 'a.webm' },
        { ...entry, id: 'clip-b', file: 'b.mp4' },
      ],
      { 'a.webm': BYTES },
    )
    const lib = loadMediaLibrary(dir)
    expect(lib.clips.map((c) => [c.id, c.sizeBytes, c.contentType])).toEqual([['clip-a', 1000, 'video/webm']])
    expect(lib.missing).toEqual(['b.mp4'])
  })

  it('has no clips without a manifest and rejects bad ones', () => {
    expect(loadMediaLibrary(mkdtempSync(join(tmpdir(), 'dronez-media-'))).clips).toEqual([])
    expect(() => loadMediaLibrary(libraryDir('{'))).toThrow(/not valid JSON/)
    expect(() => loadMediaLibrary(libraryDir([{ ...entry, file: '../etc/passwd' }]))).toThrow(/invalid/)
    expect(() => loadMediaLibrary(libraryDir([{ ...entry, file: 'a.exe' }]))).toThrow(/invalid/)
    expect(() => loadMediaLibrary(libraryDir([{ ...entry, sourceUrl: 'javascript:x', file: 'a.webm' }]))).toThrow(
      /invalid/,
    )
  })
})

describe('parseRange', () => {
  it('handles open, closed, suffix and bad ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull()
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-5', 100)).toEqual({ start: 95, end: 99 })
    expect(parseRange('bytes=200-', 100)).toBe('bad')
    expect(parseRange('bytes=5-2', 100)).toBe('bad')
    expect(parseRange('items=1-2', 100)).toBe('bad')
    expect(parseRange('bytes=-', 100)).toBe('bad')
  })
})

describe('media routes', () => {
  let server: RunningServer | null = null
  afterEach(async () => {
    await server?.close()
    server = null
  })

  async function start() {
    const lib = loadMediaLibrary(libraryDir([{ ...entry, file: 'a.webm' }], { 'a.webm': BYTES }))
    const sessions = createSessionStore(60_000)
    server = await startServer(
      {
        registry: createSiteRegistry(DEFAULT_SITES.slice(0, 1), { commRangeM: 250, intentHorizonS: 6 }, 1),
        operators: createOperatorDirectory([
          { username: 'op', displayName: 'Op', role: 'operator', passwordHash: await hashPassword('pw-123456789') },
        ]),
        sessions,
        media: lib.clips,
      },
      { host: '127.0.0.1', port: 0, allowedOrigins: [], tickHz: 1, broadcastHz: 1 },
    )
    const base = `http://127.0.0.1:${server.port}`
    const session = sessions.issue({ username: 'op', displayName: 'Op', role: 'operator' })
    return { base, token: session.token, sessions }
  }

  it('lists clips without file paths and requires sign-in', async () => {
    const { base, token } = await start()
    expect((await fetch(`${base}/api/media`)).status).toBe(401)
    const body = await (await fetch(`${base}/api/media`, { headers: { Authorization: `Bearer ${token}` } })).json()
    expect(mediaListResponseSchema.parse(body).clips).toEqual([entry])
    expect(JSON.stringify(body)).not.toContain('a.webm')
  })

  it('serves byte ranges with a reusable ticket until sign-out', async () => {
    const { base, token, sessions } = await start()
    const ticket = (clipId: string) =>
      fetch(`${base}/api/media/ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ clipId }),
      })
    expect((await ticket('nope')).status).toBe(404)
    expect((await ticket('BAD ID')).status).toBe(400)
    const { url } = mediaTicketResponseSchema.parse(await (await ticket('clip-a')).json())

    const whole = await fetch(`${base}${url}`)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-type')).toBe('video/webm')
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(BYTES)

    const part = await fetch(`${base}${url}`, { headers: { Range: 'bytes=100-199' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect(Buffer.from(await part.arrayBuffer())).toEqual(BYTES.subarray(100, 200))

    expect((await fetch(`${base}${url}`, { headers: { Range: 'bytes=5000-' } })).status).toBe(416)
    expect((await fetch(`${base}/api/media/stream?ticket=forged`)).status).toBe(401)
    sessions.revoke(token)
    expect((await fetch(`${base}${url}`)).status).toBe(401)
  })
})
