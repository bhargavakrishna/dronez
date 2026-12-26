import type { Detection, DeviceTelemetry, Sighting } from '@dronez/contract'
import { locateOnGround } from '../drones/geo'
import { logger } from '../logger'
import type { RgbImage } from './align'
import { cropFace, cropRegion } from './enhance'
import { decodeImage, normalise, type FaceEngine } from './engine'
import {
  addSample, decide, matchTrack, sampleQuality, TRACKING, type FaceTrack, type GalleryHit, type Verdict,
} from './tracks'
import { detectInTiles, matchThreshold } from './tiles'
import type { FaceBox } from './yunet'

export interface FaceSettings {
  /** Cosine similarity needed, averaged over the agreeing samples. */
  readonly threshold: number
  readonly minFacePx: number
  readonly sampleMs: number
}

export interface MatchRecord {
  readonly hit: GalleryHit
  readonly samples: number
  readonly firstAt: number
  readonly lastAt: number
  readonly position: { readonly lat: number; readonly lon: number } | null
  readonly original: Buffer
  readonly enhanced: Buffer
}

export interface PipelineDeps {
  readonly engine: FaceEngine
  readonly settings: FaceSettings
  readonly droneId: string
  readonly epoch: number
  /** Closest person on the watchlists this site may use. */
  readonly search: (embedding: readonly number[]) => Promise<GalleryHit | null>
  readonly record: (match: MatchRecord) => Promise<Sighting>
}

export interface FacePipeline {
  /** Never waits: frames arriving while one is being processed are skipped. */
  offer(jpeg: Buffer, telemetry: DeviceTelemetry): void
  detections(now?: number): readonly Detection[]
  idle(): Promise<void>
}

/** Frames are never larger than this for analysis; faces keep enough pixels at 1080p. */
const MAX_FRAME_SIDE = 1920
const MAX_FACES = 8
/** A person who stays in view refreshes their sighting this often. */
const REFRESH_MS = 10_000
/** From this size up, enhancement was measured to make no difference to matching. */
const CLEAR_FACE_PX = 112

interface LiveTrack extends FaceTrack {
  readonly position: { readonly lat: number; readonly lon: number } | null
  readonly bbox: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  readonly verdict: Verdict | null
  readonly sighting: Sighting | null
  readonly recordedAt: number
  readonly largestPx: number
  /** When the result became available; analysis time must not eat into how long it is shown. */
  readonly shownAt: number
  /** False once a later picture was analysed without finding this face: do not draw a box over the wrong spot. */
  readonly inView: boolean
}

function normalisedBox(b: FaceBox, img: RgbImage) {
  const clamp = (v: number): number => Math.min(1, Math.max(0, v))
  const x = clamp(b.x / img.width)
  const y = clamp(b.y / img.height)
  return { x, y, w: clamp((b.x + b.w) / img.width) - x, h: clamp((b.y + b.h) / img.height) - y }
}

/** Where a face sits inside its own crop, as fractions of the crop. */
interface FaceSpot {
  readonly x: number
  readonly y: number
  readonly size: number
}

const spotOf = (b: FaceBox, region: ReturnType<typeof cropRegion>): FaceSpot => ({
  x: (b.x + b.w / 2 - region.left) / region.width,
  y: (b.y + b.h / 2 - region.top) / region.height,
  size: Math.max(b.w, b.h) / region.width,
})

/** The face the crop was made for. In a crowd a neighbour is in it too, and must never be mixed in. */
export function faceAt(faces: readonly FaceBox[], image: RgbImage, spot: FaceSpot): FaceBox | undefined {
  const offset = (f: FaceBox): number =>
    Math.hypot((f.x + f.w / 2) / image.width - spot.x, ((f.y + f.h / 2) / image.height - spot.y) * (image.height / image.width))
  return faces.filter((f) => offset(f) < spot.size * 0.3).sort((a, b) => offset(a) - offset(b))[0]
}

/** Sample -> enhance -> match for one drone connection. Unmatched faces live only in memory, for seconds. */
export function createFacePipeline({ engine, settings, droneId, epoch, search, record }: PipelineDeps): FacePipeline {
  let tracks: readonly LiveTrack[] = []
  let nextSeq = 1
  let lastSampleAt = 0
  let running: Promise<void> | null = null

  /** Averages the untouched face with its enhanced version: better on small faces, no worse on clear ones. */
  async function identityVector(raw: readonly number[], enhanced: Buffer, spot: FaceSpot): Promise<readonly number[]> {
    const image = await decodeImage(enhanced)
    const face = faceAt(await engine.detect(image), image, spot)
    if (!face) return raw
    const vector = await engine.embed(image, face.landmarks)
    return normalise(raw.map((v, i) => v + vector[i]!))
  }

  /** The slow part, run for every face in the frame at once. */
  async function examine(img: RgbImage, box: FaceBox) {
    const [embedding, crops] = await Promise.all([engine.embed(img, box.landmarks), cropFace(img, box)])
    const small = Math.max(box.w, box.h) < CLEAR_FACE_PX
    const hit = await search(small ? await identityVector(embedding, crops.enhanced, spotOf(box, cropRegion(img, box))) : embedding)
    return { box, embedding, crops, hit }
  }

  type Examined = Awaited<ReturnType<typeof examine>>
  function extendTrack({ box, embedding, crops, hit }: Examined, img: RgbImage, t: DeviceTelemetry, at: number, live: readonly LiveTrack[]) {
    const previous = matchTrack(live, box, embedding) as LiveTrack | null
    const samples = addSample(previous?.samples ?? [], { at, quality: sampleQuality(box), hit, crops })
    const bbox = normalisedBox(box, img)
    const largestPx = Math.max(previous?.largestPx ?? 0, box.w, box.h)
    const track: LiveTrack = {
      seq: previous?.seq ?? nextSeq++,
      box, embedding, samples, bbox,
      firstAt: previous?.firstAt ?? at,
      lastAt: at,
      position: locateOnGround(t, bbox.x + bbox.w / 2, bbox.y + bbox.h, img.width / img.height),
      verdict: decide(samples, matchThreshold(settings.threshold, largestPx)),
      sighting: previous?.sighting ?? null,
      recordedAt: previous?.recordedAt ?? 0,
      shownAt: at,
      largestPx,
      inView: true,
    }
    return { track, previous }
  }

  async function recordMatch(track: LiveTrack): Promise<LiveTrack> {
    if (!track.verdict?.matched) return { ...track, sighting: null, recordedAt: 0 }
    const sameSubject = track.sighting?.subjectId === track.verdict.hit.subjectId
    if (sameSubject && track.lastAt - track.recordedAt < REFRESH_MS) return track
    const { hit, agreeing } = track.verdict
    const best = agreeing.reduce((a, b) => (b.quality > a.quality ? b : a))
    const sighting = await record({
      hit, samples: agreeing.length, firstAt: track.firstAt, lastAt: track.lastAt,
      position: track.position, original: best.crops.original, enhanced: best.crops.enhanced,
    })
    return { ...track, sighting, recordedAt: track.lastAt }
  }

  async function process(jpeg: Buffer, t: DeviceTelemetry, at: number): Promise<void> {
    const img = await decodeImage(jpeg, MAX_FRAME_SIDE)
    const faces = (await detectInTiles(engine, img, settings.minFacePx)).filter((f) => Math.max(f.w, f.h) >= settings.minFacePx)
      // Largest first: they are the ones that can be recognised.
      .sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_FACES)
    let live = tracks.filter((x) => at - x.shownAt < TRACKING.expireMs)
    const updated: LiveTrack[] = []
    for (const face of await Promise.all(faces.map((f) => examine(img, f)))) {
      const { track, previous } = extendTrack(face, img, t, at, live)
      // One face per track per frame.
      live = live.filter((x) => x !== previous)
      // One face failing (its subject was just deleted, say) must not lose the others.
      const recorded = await recordMatch(track).catch((error: unknown) => {
        logger.warn('Match not stored', { droneId, error: error instanceof Error ? error.message : String(error) })
        return { ...track, samples: [], verdict: null, sighting: null, recordedAt: 0 }
      })
      updated.push(recorded)
    }
    const shownAt = Date.now()
    tracks = [...updated.map((x) => ({ ...x, shownAt })), ...live.map((x) => ({ ...x, inView: false }))]
  }

  const toDetection = (t: LiveTrack): Detection => {
    const matched = t.verdict?.matched === true && t.sighting !== null
    return {
      id: `${droneId}:face-${epoch}-${t.seq}`,
      label: 'face',
      sensor: 'eo',
      severity: matched ? 'critical' : 'info',
      confidence: Math.min(1, t.box.score),
      ...(t.position ? { position: { ...t.position, alt: 0 } } : {}),
      observers: [{ droneId, confidence: Math.min(1, t.box.score), ...(t.inView ? { bbox: t.bbox } : {}) }],
      corroboration: 'single',
      confirmedBy: [droneId],
      status: 'tracking',
      firstSeenS: t.firstAt / 1000,
      lastSeenS: t.lastAt / 1000,
      ...(t.verdict
        ? {
            face: {
              status: matched ? ('match' as const) : ('no_match' as const),
              similarity: Math.min(1, Math.max(0, t.verdict.hit.similarity)),
              droneId,
              seenS: t.lastAt / 1000,
              ...(matched
                ? {
                    subjectId: t.verdict.hit.subjectId, list: t.verdict.hit.list,
                    review: t.sighting!.status, sightingId: t.sighting!.id,
                  }
                : {}),
            },
          }
        : {}),
    }
  }

  return {
    offer(jpeg, telemetry) {
      const now = Date.now()
      if (running || now - lastSampleAt < settings.sampleMs) return
      lastSampleAt = now
      running = process(jpeg, telemetry, now)
        .catch((error: unknown) =>
          logger.warn('Face sample failed', { droneId, error: error instanceof Error ? error.message : String(error) }),
        )
        .finally(() => {
          running = null
        })
    },
    detections: (now = Date.now()) => tracks.filter((t) => now - t.shownAt < TRACKING.expireMs).map(toDetection),
    idle: async () => running ?? undefined,
  }
}
