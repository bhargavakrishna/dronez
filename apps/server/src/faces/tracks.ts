import { iou, type FaceBox } from './yunet'
import type { FaceCrops } from './enhance'

export interface GalleryHit {
  readonly subjectId: string
  readonly list: string
  readonly similarity: number
}

export interface FaceSample {
  readonly at: number
  readonly quality: number
  /** Closest enrolled person, however weak; null when the gallery is empty. */
  readonly hit: GalleryHit | null
  readonly crops: FaceCrops
}

export interface FaceTrack {
  readonly seq: number
  readonly box: FaceBox
  readonly embedding: readonly number[]
  readonly firstAt: number
  readonly lastAt: number
  readonly samples: readonly FaceSample[]
}

export const TRACKING = {
  maxSamples: 8,
  minSamples: 3,
  /** Share of a track's samples that must name the same person. */
  minAgreement: 0.6,
  /** Same person between two samples: looks alike, or overlaps and is not clearly someone else. */
  sameFace: 0.5,
  notDifferent: 0.25,
  expireMs: 2500,
} as const

export const cosine = (a: readonly number[], b: readonly number[]): number => a.reduce((s, x, i) => s + x * b[i]!, 0)

/**
 * Which existing track a face continues. Looks beat position, so two people crossing between
 * samples do not swap tracks and have their evidence mixed.
 */
export function matchTrack(tracks: readonly FaceTrack[], box: FaceBox, embedding: readonly number[]): FaceTrack | null {
  const best = tracks
    .map((track) => ({ track, looks: cosine(track.embedding, embedding), overlap: iou(track.box, box) }))
    .filter((c) => c.looks >= TRACKING.sameFace || (c.overlap > 0.3 && c.looks >= TRACKING.notDifferent))
    .sort((a, b) => b.looks - a.looks)[0]
  return best?.track ?? null
}

/** Keeps the best samples by quality, so a few sharp views outvote many blurred ones. */
export const addSample = (samples: readonly FaceSample[], next: FaceSample): readonly FaceSample[] =>
  [...samples, next].sort((a, b) => b.quality - a.quality).slice(0, TRACKING.maxSamples)

export interface Verdict {
  readonly hit: GalleryHit
  readonly matched: boolean
  readonly agreeing: readonly FaceSample[]
}

/** null = not enough looks yet, or nobody enrolled to compare with. */
export function decide(samples: readonly FaceSample[], threshold: number): Verdict | null {
  if (samples.length < TRACKING.minSamples) return null
  const named = samples.filter((s) => s.hit)
  const votes = new Map(
    named.map((s) => [s.hit!.subjectId, named.filter((o) => o.hit!.subjectId === s.hit!.subjectId)] as const),
  )
  const agreeing = [...votes.values()].sort((a, b) => b.length - a.length)[0]
  if (!agreeing) return null
  const similarity = agreeing.reduce((sum, s) => sum + s.hit!.similarity, 0) / agreeing.length
  const matched =
    agreeing.length >= TRACKING.minSamples &&
    agreeing.length >= samples.length * TRACKING.minAgreement &&
    similarity >= threshold
  return { hit: { ...agreeing[0]!.hit!, similarity }, matched, agreeing }
}

/** 0..1 from size, detector certainty and how squarely the face looks at the camera. */
export function sampleQuality(box: FaceBox): number {
  const [rightEye, leftEye, nose] = box.landmarks
  const eyes = Math.hypot(leftEye!.x - rightEye!.x, leftEye!.y - rightEye!.y)
  const offCentre = Math.abs(nose!.x - (leftEye!.x + rightEye!.x) / 2) / Math.max(eyes, 1)
  const size = Math.min(1, Math.max(box.w, box.h) / 112)
  return size * box.score * Math.max(0, 1 - offCentre)
}
