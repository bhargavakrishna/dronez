import { readFileSync } from 'node:fs'
import { detectionSchema, severityLevelSchema } from '@dronez/contract'
import { z } from 'zod'
import type { AnomalyProfile, InternalAnomalyProfile } from './catalog'

const label = detectionSchema.shape.label
const sensor = detectionSchema.shape.sensor
const range = z.tuple([z.number(), z.number()]).refine(([a, b]) => a <= b, 'range must be [min, max]')
const unitRange = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).refine(([a, b]) => a <= b)

const groundSchema = z.object({
  label,
  sensor,
  severity: severityLevelSchema,
  sizeM: z.number().positive().max(500),
  speedMps: z.number().min(0).max(60).default(0),
  visibility: z.number().min(0).max(1).default(0.8),
  attributes: z.record(z.string().regex(/^[\w ]{1,24}$/), z.union([z.number(), z.string().max(64)])).optional(),
})

const internalSchema = z.object({
  label,
  sensor,
  severity: severityLevelSchema,
  durationS: range,
  confidence: unitRange,
  ranges: z.record(z.string().regex(/^[\w ]{1,24}$/), range).optional(),
})

export const catalogFileSchema = z.object({
  ground: z.array(groundSchema).max(100).optional(),
  internal: z.array(internalSchema).max(100).optional(),
})

export interface LoadedCatalog {
  readonly ground?: readonly AnomalyProfile[]
  readonly internal?: readonly InternalAnomalyProfile[]
}

/** Parses a user-supplied catalog. Throws a readable error naming the bad field. */
export function parseCatalog(json: string, source: string): LoadedCatalog {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error(`Anomaly catalog ${source} is not valid JSON`)
  }
  const parsed = catalogFileSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Anomaly catalog ${source} is invalid: ${issues}`)
  }
  return parsed.data
}

export function loadCatalogFile(path: string): LoadedCatalog {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read anomaly catalog ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return parseCatalog(text, path)
}
