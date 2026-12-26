import { z } from 'zod'
import { bboxSchema } from './detection'

/** Watchlist enrolment and face sightings. Pictures are fetched separately, with authorisation. */

const id = z.string().regex(/^[a-z0-9-]{2,40}$/)
/** Printable, no markup. */
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[\p{L}\p{N} _.,:;()#%/+'&-]+$/u)

export const watchlistSchema = z.object({ id, name: z.string(), subjects: z.number().int().min(0) })
export const watchlistsResponseSchema = z.object({ watchlists: z.array(watchlistSchema) })

export const subjectIdSchema = z.string().regex(/^[\w.-]{1,32}$/)

export const subjectSchema = z.object({
  id: subjectIdSchema,
  watchlistId: id,
  watchlistName: z.string(),
  legalBasis: z.string(),
  createdBy: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
})
export const subjectsResponseSchema = z.object({ subjects: z.array(subjectSchema) })

export const enrolRequestSchema = z.object({
  /** Your own case or file reference. Not a name: identities stay in your system of record. */
  id: subjectIdSchema,
  watchlistId: id,
  /** Why you are allowed to look for this person (court order, trespass notice, missing-person case...). */
  legalBasis: text(200),
  expiresInDays: z.number().int().min(1).max(365),
  /** One clear photo of only this person: JPEG, PNG or WebP as base64. */
  photo: z.base64().max(8_000_000),
})

/** A face in one picture of a video, compared with the wanted people. `match` is about this picture alone. */
export const foundFaceSchema = z.object({
  bbox: bboxSchema,
  /** To the closest of the wanted people. */
  similarity: z.number().min(0).max(1),
  match: z.boolean(),
  /** Who it looks like; null without a match. */
  subjectId: subjectIdSchema.nullable(),
})
export const findFacesResponseSchema = z.object({ faces: z.array(foundFaceSchema) })

export const reviewStatusSchema = z.enum(['pending', 'confirmed', 'rejected'])

/** What the vision model said about the picture. Advisory; it never identifies anyone. */
export const assessmentSchema = z.object({
  usable: z.boolean(),
  realPerson: z.boolean(),
  issues: z.array(z.string().max(80)).max(6),
  scene: z.string().max(400),
  model: z.string().max(120),
})

export const sightingSchema = z.object({
  id: z.uuid(),
  siteId: id,
  droneId: z.string(),
  subjectId: subjectIdSchema,
  list: z.string(),
  similarity: z.number().min(0).max(1),
  /** Separate camera samples that agreed on this person. */
  samples: z.number().int().min(1),
  status: reviewStatusSchema,
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
  /** Estimated ground position of the person. */
  position: z.object({ lat: z.number(), lon: z.number() }).nullable(),
  assessment: assessmentSchema.nullable(),
  reviewedBy: z.string().nullable(),
})
export const sightingsResponseSchema = z.object({ sightings: z.array(sightingSchema) })
export const reviewRequestSchema = z.object({ status: z.enum(['confirmed', 'rejected']) })

/** Live push: a new sighting, or a change to one already shown. */
export const sightingMessageSchema = z.object({ type: z.literal('sighting'), sighting: sightingSchema })

export const droneLocationSchema = z.object({
  siteId: id,
  droneId: z.string(),
  online: z.boolean(),
  lastSeenAt: z.number(),
  position: z.object({ lat: z.number(), lon: z.number(), alt: z.number() }),
  headingDeg: z.number(),
  battery: z.number(),
})
export const locationsResponseSchema = z.object({ drones: z.array(droneLocationSchema) })
export const trackResponseSchema = z.object({
  points: z.array(z.object({ at: z.number(), lat: z.number(), lon: z.number(), alt: z.number() })),
})

export type Watchlist = z.infer<typeof watchlistSchema>
export type Subject = z.infer<typeof subjectSchema>
export type FoundFace = z.infer<typeof foundFaceSchema>
export type EnrolRequest = z.infer<typeof enrolRequestSchema>
export type Sighting = z.infer<typeof sightingSchema>
export type Assessment = z.infer<typeof assessmentSchema>
export type ReviewStatus = z.infer<typeof reviewStatusSchema>
export type DroneLocation = z.infer<typeof droneLocationSchema>
