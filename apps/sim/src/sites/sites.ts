import { readFileSync } from 'node:fs'
import { FORMATIONS } from '@dronez/contract'
import { z } from 'zod'
import { catalogFileSchema } from '../perception/catalogFile'
import { GIMBAL_LIMITS } from '@dronez/contract'
import { SCENE_KINDS } from '../video/scene'
import { MISSIONS, type MissionProfile } from './missions'

/** A place of work: where the swarm flies and what mission it runs there. */
export interface SiteDefinition {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly location: { readonly lat: number; readonly lon: number }
  readonly mission: MissionProfile
}

export const DEFAULT_SITES: readonly SiteDefinition[] = [
  {
    id: 'blr-perimeter',
    name: 'Bengaluru Tech Park',
    description: 'Round-the-clock perimeter patrol of the campus fence line and gates.',
    location: { lat: 12.9716, lon: 77.5946 },
    mission: MISSIONS['perimeter-patrol']!,
  },
  {
    id: 'hosur-wh7',
    name: 'Hosur Warehouse 7',
    description: 'Indoor/yard security sweeps: docks, restricted aisles, fire watch.',
    location: { lat: 12.7409, lon: 77.8253 },
    mission: MISSIONS['warehouse-security']!,
  },
  {
    id: 'pavagada-solar',
    name: 'Pavagada Solar Park',
    description: 'Thermal and visual inspection of panel rows and inverters.',
    location: { lat: 14.251, lon: 77.448 },
    mission: MISSIONS['solar-inspection']!,
  },
  {
    id: 'nandi-sar',
    name: 'Nandi Hills',
    description: 'Search & rescue over forest trails after a missing-hiker report.',
    location: { lat: 13.3702, lon: 77.6835 },
    mission: MISSIONS['search-rescue']!,
  },
  {
    id: 'whitefield-p2',
    name: 'Whitefield Parking P2',
    description: 'Oblique-camera patrol of a 6,500-bay surface lot: fire lanes, break-ins, abandoned cars.',
    location: { lat: 12.9698, lon: 77.75 },
    mission: MISSIONS['parking-patrol']!,
  },
]

const siteFileEntry = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(1).max(80),
  description: z.string().max(240).default(''),
  lat: z.number().min(-85).max(85),
  lon: z.number().min(-180).max(180),
  mission: z.string().refine((k) => k in MISSIONS, `mission must be one of: ${Object.keys(MISSIONS).join(', ')}`),
  /** Optional per-site tweaks: fleet size, altitude, formation and your own anomaly types. */
  activeDrones: z.number().int().min(1).max(200).optional(),
  reserveDrones: z.number().int().min(0).max(50).optional(),
  cruiseAltM: z.number().min(10).max(200).optional(),
  formation: z.enum(FORMATIONS).optional(),
  scene: z.enum(SCENE_KINDS).optional(),
  gimbalPitchDeg: z.number().min(GIMBAL_LIMITS.pitchDeg.min).max(GIMBAL_LIMITS.pitchDeg.max).optional(),
  /** Watchlist name for face recognition, or false to turn face recognition off at this site. */
  watchlist: z
    .union([
      z
        .string()
        .min(1)
        .max(32)
        .regex(/^[\p{L}\p{N} _.,:;()#%/+-]+$/u),
      z.literal(false),
    ])
    .optional(),
  catalog: catalogFileSchema.optional(),
})

export const sitesFileSchema = z
  .array(siteFileEntry)
  .min(1)
  .max(50)
  .refine((list) => new Set(list.map((s) => s.id)).size === list.length, 'site ids must be unique')

export function parseSites(json: string, source: string): readonly SiteDefinition[] {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error(`Sites file ${source} is not valid JSON`)
  }
  const parsed = sitesFileSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Sites file ${source} is invalid: ${issues}`)
  }
  return parsed.data.map((s): SiteDefinition => {
    const { watchlist: baseWatchlist, ...base } = MISSIONS[s.mission]!
    const watchlist = s.watchlist === false ? undefined : (s.watchlist ?? baseWatchlist)
    return {
      id: s.id,
      name: s.name,
      description: s.description,
      location: { lat: s.lat, lon: s.lon },
      mission: {
        ...base,
        activeDrones: s.activeDrones ?? base.activeDrones,
        reserveDrones: s.reserveDrones ?? base.reserveDrones,
        cruiseAltM: s.cruiseAltM ?? base.cruiseAltM,
        formation: s.formation ?? base.formation,
        scene: s.scene ?? base.scene,
        gimbalPitchDeg: s.gimbalPitchDeg ?? base.gimbalPitchDeg,
        ...(watchlist ? { watchlist } : {}),
        ground: s.catalog?.ground ?? base.ground,
        internal: s.catalog?.internal ?? base.internal,
      },
    }
  })
}

export function loadSitesFile(path: string): readonly SiteDefinition[] {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read sites file ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return parseSites(text, path)
}
