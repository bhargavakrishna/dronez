import type { FoundFace } from '@dronez/contract'

/** What was seen at one moment of a video. */
export interface VideoSample {
  readonly timeS: number
  readonly faces: readonly FoundFace[]
}

/** A stretch of video in which the person was seen. */
export interface Appearance {
  readonly fromS: number
  readonly toS: number
  readonly bestS: number
  readonly similarity: number
  readonly samples: number
}

/** The live system also wants three agreeing looks before it speaks of a match. */
const MIN_LOOKS = 3
const STEP_S = 0.4
const MAX_SAMPLES = 600
/** Someone who turns away for a moment is still the same appearance. */
const MAX_GAP_S = 1.5

/** Long videos are looked at less often and faster, so a search always ends in reasonable time. */
export const sampleStep = (durationS: number): number => Math.max(STEP_S, durationS / MAX_SAMPLES)
export const sampleSpeed = (durationS: number): number => Math.min(8, sampleStep(durationS) / STEP_S)

/** Answers can overtake each other; keeps them in the order of the video. */
export const addSample = (samples: readonly VideoSample[], next: VideoSample): readonly VideoSample[] =>
  [...samples, next].sort((a, b) => a.timeS - b.timeS)

/** Up to here every picture taken has been answered, so the video can be shown with its boxes. */
export function answeredUntil(samples: readonly VideoSample[], waitingS: readonly number[]): number {
  const firstWaiting = Math.min(...waitingS)
  return samples.reduce((until, s) => (s.timeS < firstWaiting ? Math.max(until, s.timeS) : until), 0)
}

/** Each time this person was seen. */
export function appearances(samples: readonly VideoSample[], stepS: number, subjectId: string): readonly Appearance[] {
  return samples.reduce<readonly Appearance[]>((found, s) => {
    const face = s.faces.find((f) => f.match && f.subjectId === subjectId)
    if (!face) return found
    const last = found.at(-1)
    if (!last || s.timeS - last.toS > Math.max(MAX_GAP_S, stepS * 3) + 0.001) {
      return [...found, { fromS: s.timeS, toS: s.timeS, bestS: s.timeS, similarity: face.similarity, samples: 1 }]
    }
    const better = face.similarity > last.similarity
    return [
      ...found.slice(0, -1),
      {
        ...last,
        toS: s.timeS,
        samples: last.samples + 1,
        bestS: better ? s.timeS : last.bestS,
        similarity: better ? face.similarity : last.similarity,
      },
    ]
  }, [])
}

export const isSolid = (a: Appearance): boolean => a.samples >= MIN_LOOKS

const RECHECK_REACH_S = 1.6
const MAX_RECHECKS = 40

/**
 * A slow computer looks at few pictures while the video plays, so a real match can be seen only once. These are the
 * moments around such matches that the normal step would have covered. The rule for a find stays the same.
 */
export function recheckTimes(samples: readonly VideoSample[], stepS: number, durationS: number, ids: readonly string[]): readonly number[] {
  const steps = Math.floor(RECHECK_REACH_S / STEP_S)
  return ids
    .flatMap((id) => appearances(samples, stepS, id))
    .filter((a) => !isSolid(a))
    .flatMap((a) => Array.from({ length: steps * 2 + 1 }, (_, i) => a.bestS + (i - steps) * STEP_S))
    .filter((t) => t >= 0 && t < durationS)
    .sort((a, b) => a - b)
    .reduce<readonly number[]>(
      (kept, t) => ([...kept, ...samples.map((s) => s.timeS)].some((k) => Math.abs(k - t) < STEP_S * 0.6) ? kept : [...kept, t]),
      [],
    )
    .slice(0, MAX_RECHECKS)
}

/** Forgets the oldest pictures without a wanted person first, so a long live search keeps every sighting. */
export function trimSamples(samples: readonly VideoSample[], max: number): readonly VideoSample[] {
  if (samples.length <= max) return samples
  const seen = (s: VideoSample): boolean => s.faces.some((f) => f.match)
  const kept = samples.filter((s, i) => i >= samples.length - max / 2 || seen(s))
  return kept.slice(-max)
}

export type SearchVerdict = 'found' | 'unsure' | 'not_found' | 'no_faces'

export function verdictOf(samples: readonly VideoSample[], found: readonly Appearance[]): SearchVerdict {
  if (found.some(isSolid)) return 'found'
  if (found.length > 0) return 'unsure'
  return samples.some((s) => s.faces.length > 0) ? 'not_found' : 'no_faces'
}

/** Beyond these a box would be a guess. */
const HOLD_S = 0.5
const MAX_HOLD_S = 1
const MAX_GLIDE_S = 1.5

const middle = (f: FoundFace) => ({ x: f.bbox.x + f.bbox.w / 2, y: f.bbox.y + f.bbox.h / 2 })
const mix = (a: number, b: number, share: number): number => a + (b - a) * share

/** The same face in the next picture: near, of similar size, and alike. A scene change must not hand a name on. */
function continuation(face: FoundFace, next: readonly FoundFace[]): FoundFace | undefined {
  const from = middle(face)
  const size = Math.max(face.bbox.w, face.bbox.h)
  return next
    .filter((n) => !n.subjectId || !face.subjectId || n.subjectId === face.subjectId)
    .filter((n) => Math.abs(n.similarity - face.similarity) < 0.35 && n.bbox.h < face.bbox.h * 2 && n.bbox.h > face.bbox.h / 2)
    .map((n) => ({ n, away: Math.hypot(middle(n).x - from.x, middle(n).y - from.y) }))
    // Named in only one of the two pictures: the same person only if the face hardly moved.
    .filter(({ n, away }) => away < (n.subjectId === face.subjectId ? size * 3 : size / 2))
    .sort((a, b) => a.away - b.away)[0]?.n
}

/** Where every face is at any moment: boxes glide between the pictures that were looked at. */
export function facesAt(samples: readonly VideoSample[], timeS: number, stepS: number): readonly FoundFace[] {
  const index = samples.filter((s) => s.timeS <= timeS + 0.001).length - 1
  const before = samples[index]
  const after = samples[index + 1]
  const holdS = Math.min(MAX_HOLD_S, Math.max(HOLD_S, stepS))
  if (!before) return after && after.timeS - timeS <= holdS ? after.faces : []
  const glides = after && after.timeS - before.timeS <= MAX_GLIDE_S
  const share = after ? (timeS - before.timeS) / (after.timeS - before.timeS) : 0
  const taken = new Set<FoundFace>()
  return before.faces.flatMap((face) => {
    const next = glides && continuation(face, after.faces.filter((f) => !taken.has(f)))
    if (!next) return timeS - before.timeS <= holdS / 2 ? [face] : []
    taken.add(next)
    const { bbox: a } = face
    const { bbox: b } = next
    const { similarity, match, subjectId } = share < 0.5 ? face : next
    return [
      {
        bbox: { x: mix(a.x, b.x, share), y: mix(a.y, b.y, share), w: mix(a.w, b.w, share), h: mix(a.h, b.h, share) },
        similarity,
        match,
        subjectId,
      },
    ]
  })
}

export function formatVideoTime(s: number): string {
  const tenths = Math.round(s * 10)
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`
}

/** Longest a live picture is held back so that its boxes are ready with it. */
export const MAX_DELAY_S = 4.5
const DELAY_MARGIN_S = 0.1

/**
 * How far behind live to show a stream. Grows at once when the answers are late and shrinks slowly, so the picture
 * runs evenly instead of jumping with every answer.
 */
export function nextDelay(delayS: number, lagS: number, passedS: number): number {
  const needed = Math.min(MAX_DELAY_S, lagS + DELAY_MARGIN_S)
  return needed > delayS ? needed : Math.max(needed, delayS - passedS * 0.1)
}
