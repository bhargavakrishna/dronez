import type { FaceResult } from '@dronez/contract'
import { randomBetween, type Rng } from '../math/rng'
import { shapeFor } from '../video/shapes'
import type { WorldObject } from './world'

/**
 * Simulated face recognition against a site watchlist (gallery). Faces only resolve when the
 * camera is close and looking from the side: from straight above you see the top of a head.
 * Subject ids are fictional gallery keys; no names or face images exist anywhere.
 */
export const FACE = {
  /** Slant range beyond which a face is too few pixels to match (4K sensor, no zoom). */
  maxRangeM: 45,
  /** Steeper than this (degrees below horizontal, drone to person) shows the top of the head. */
  maxDepressionDeg: 62,
  matchThreshold: 0.6,
  /** Share of simulated people who are on the site watchlist. */
  watchlistShare: 0.3,
} as const

const hashString = (s: string): number => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  // Avalanche so near-identical ids (obj-1, obj-2...) land far apart.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Ground truth: the watchlist entry this simulated person matches, or null. Stable per object. */
export function enrolledSubject(objectId: string): string | null {
  if (hashString(objectId) >= FACE.watchlistShare) return null
  return `WL-${String(Math.floor(hashString(`${objectId}#id`) * 9000) + 1000)}`
}

export const isPerson = (o: WorldObject): boolean => shapeFor(o.profile.label).kind === 'person'

export interface FaceObservation {
  readonly similarity: number
  /** Set only when the similarity clears the match threshold. */
  readonly subjectId: string | null
}

/** One face-recognition attempt from a drone at this geometry; null when no face is resolvable. */
export function recogniseFace(
  objectId: string,
  rangeM: number,
  depressionDeg: number,
  rng: Rng,
): FaceObservation | null {
  if (rangeM > FACE.maxRangeM || depressionDeg > FACE.maxDepressionDeg) return null
  const quality = 1 - rangeM / FACE.maxRangeM
  const subject = enrolledSubject(objectId)
  const similarity = subject
    ? Math.min(0.99, 0.5 + 0.45 * quality + randomBetween(rng, -0.05, 0.05))
    : randomBetween(rng, 0.12, 0.42)
  const rounded = Number(similarity.toFixed(3))
  return { similarity: rounded, subjectId: subject && rounded >= FACE.matchThreshold ? subject : null }
}

/** A match is sticky (best one kept); otherwise the latest attempt wins. */
export function mergeFace(
  prev: FaceResult | undefined,
  next: FaceObservation,
  droneId: string,
  seenS: number,
): FaceResult {
  const result: FaceResult = next.subjectId
    ? { status: 'match', subjectId: next.subjectId, similarity: next.similarity, droneId, seenS }
    : { status: 'no_match', similarity: next.similarity, droneId, seenS }
  if (!prev) return result
  if (prev.status === 'match' && (result.status !== 'match' || result.similarity <= prev.similarity)) return prev
  return result
}
