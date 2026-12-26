/**
 * Part of `npm run dev:sample`, a ready-made test of the whole chain. Downloads public-domain NASA photos, turns
 * them into a short "drone" video, and puts one person from it on the demo watchlist using a
 * DIFFERENT photo of them. The drone then transmits that video. Development server only.
 */
import { execFile } from 'node:child_process'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const DIR = fileURLToPath(new URL('../../sample', import.meta.url))
const SERVER = process.env.SAMPLE_SERVER_URL ?? 'http://127.0.0.1:8790'
const SUBJECT = 'SAMPLE-01'
/** Same public demo password as the seeded accounts; a real server does not have it. */
const DEMO_LOGIN = { tenant: 'demo', username: 'admin', password: 'dronez-demo-66b459' }

const COMMONS = 'https://commons.wikimedia.org/wiki/Special:FilePath'
const PHOTOS = {
  enrol: 'Commander Eileen Collins - GPN-2000-001177.jpg',
  walkout: '114215main walkout-lg.jpg',
  flight: 'Eileen Collins (S93-E-5033, 1999-07-24).jpg',
  group: '1990 NASA Astronaut Group.jpg',
} as const
const SCENES = [['walkout', 8], ['flight', 6], ['group', 6]] as const

const print = (line: string): boolean => process.stdout.write(`${line}\n`)
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

async function download(name: keyof typeof PHOTOS): Promise<string> {
  const path = join(DIR, `${name}.jpg`)
  if (await exists(path)) return path
  const url = `${COMMONS}/${encodeURIComponent(PHOTOS[name])}?width=1280`
  const res = await fetch(url, { headers: { 'User-Agent': 'dronez-sample/1.0' }, signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`Could not download "${PHOTOS[name]}" (HTTP ${res.status}). Try again in a minute.`)
  await writeFile(path, Buffer.from(await res.arrayBuffer()))
  return path
}

/** Slow downward pan over each photo, joined into one looping 1280x720 clip. */
async function makeVideo(photos: Readonly<Record<string, string>>): Promise<string> {
  const out = join(DIR, 'sample.mp4')
  const inputs = SCENES.flatMap(([name, seconds]) => ['-loop', '1', '-t', String(seconds), '-r', '10', '-i', photos[name]!])
  const pan = SCENES.map(([, seconds], i) =>
    `[${i}:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720:0:'(ih-720)*0.25*min(1,t/${seconds})',setsar=1,format=yuv420p[v${i}]`,
  )
  const join_ = `${SCENES.map((_, i) => `[v${i}]`).join('')}concat=n=${SCENES.length}:v=1[v]`
  await run('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', [...pan, join_].join(';'), '-map', '[v]', '-c:v', 'libx264', out])
  return out
}

/** The server is usually starting at the same moment. */
async function waitForServer(): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const up = await fetch(`${SERVER}/healthz`).then((r) => r.ok, () => false)
    if (up) return
    await sleep(500)
  }
  throw new Error(`No server at ${SERVER}. Start everything with: npm run dev:sample`)
}

async function call(path: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${SERVER}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
}

async function enrolSample(photo: string): Promise<void> {
  const login = await call('/api/login', DEMO_LOGIN)
  if (!login.ok) throw new Error('Could not sign in with the demo account: this only works on a development server')
  const { token } = (await login.json()) as { token: string }
  const res = await call('/api/subjects', {
    id: SUBJECT, watchlistId: 'trespass', legalBasis: 'Software test with public-domain photos', expiresInDays: 7,
    photo: (await readFile(photo)).toString('base64'),
  }, token)
  if (!res.ok && res.status !== 409) throw new Error(((await res.json()) as { error: string }).error)
}

async function main(): Promise<void> {
  await mkdir(DIR, { recursive: true })
  const names = Object.keys(PHOTOS) as (keyof typeof PHOTOS)[]
  // One at a time: Wikimedia limits parallel downloads.
  const photos: Record<string, string> = {}
  for (const name of names) photos[name] = await download(name)
  const video = await makeVideo(photos)
  await waitForServer()
  await enrolSample(photos.enrol!)
  print(`Ready: ${SUBJECT} is on the "Trespass notice" list and appears in ${video}`)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
