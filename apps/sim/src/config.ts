import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { loadOperatorsFile, type OperatorRecord } from './auth/operators'
import { loadCatalogFile } from './perception/catalogFile'
import { DEFAULT_PERCEPTION } from './perception/perception'
import type { SiteTemplate } from './sites/registry'
import { DEFAULT_SITES, loadSitesFile, type SiteDefinition } from './sites/sites'
import type { ServerOptions } from './server/server'
import type { SimConfig } from './swarm/swarm'

/** Shipped demo accounts. Development only: refused when NODE_ENV=production. */
export const EXAMPLE_OPERATORS_FILE = fileURLToPath(new URL('../operators.example.json', import.meta.url))

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  SIM_HOST: z.string().default('127.0.0.1'),
  SIM_PORT: z.coerce.number().int().min(1).max(65_535).default(8787),
  SIM_ALLOWED_ORIGINS: z.string().default('http://localhost:5180,http://127.0.0.1:5180'),
  SIM_SEED: z.coerce.number().int().default(42),
  /** JSON list of operator accounts (see operators.example.json and `npm run hash-password`). */
  SIM_OPERATORS_FILE: z.string().min(1).optional(),
  SIM_SESSION_TTL_MIN: z.coerce
    .number()
    .int()
    .min(5)
    .max(7 * 24 * 60)
    .default(12 * 60),
  /** JSON list of sites (places of work) and their missions. Defaults to four demo sites. */
  SIM_SITES_FILE: z.string().min(1).optional(),
  /** Folder with media.json and the recorded clips it lists (real footage camera source). */
  SIM_MEDIA_DIR: z.string().min(1).default('media'),
  /** e.g. https://video-gw.local/{id}/stream.mjpg or a WHEP endpoint: any http(s) feed, one per drone. */
  SIM_STREAM_URL_TEMPLATE: z
    .string()
    .regex(/^https?:\/\/\S+$/i, 'must be an http(s) URL')
    .optional(),
  SIM_STREAM_KIND: z.enum(['video', 'mjpeg', 'whep']).default('mjpeg'),
  /** Overrides every site's spawn rate when set. */
  SIM_ANOMALY_SPAWN_PER_MIN: z.coerce.number().min(0).max(600).optional(),
  SIM_ANOMALY_INTERNAL_PER_MIN: z.coerce.number().min(0).max(60).default(DEFAULT_PERCEPTION.internalPerDronePerMin),
  /** Replaces the anomaly types of every site. Prefer a per-site "catalog" in SIM_SITES_FILE. */
  SIM_ANOMALY_CATALOG: z.string().min(1).optional(),
})

export interface AppConfig {
  /** Base flight parameters; each site overrides origin, fleet size, altitude and formation. */
  readonly sim: SimConfig
  readonly server: ServerOptions
  readonly seed: number
  readonly sites: readonly SiteDefinition[]
  readonly siteTemplate: SiteTemplate
  readonly operators: readonly OperatorRecord[]
  readonly operatorsSource: string
  readonly sessionTtlMs: number
  readonly mediaDir: string
}

function resolveSites(e: z.infer<typeof envSchema>): readonly SiteDefinition[] {
  const sites = e.SIM_SITES_FILE ? loadSitesFile(e.SIM_SITES_FILE) : DEFAULT_SITES
  if (!e.SIM_ANOMALY_CATALOG) return sites
  const custom = loadCatalogFile(e.SIM_ANOMALY_CATALOG)
  return sites.map((s) => ({
    ...s,
    mission: {
      ...s.mission,
      ground: custom.ground ?? s.mission.ground,
      internal: custom.internal ?? s.mission.internal,
    },
  }))
}

function resolveOperatorsFile(e: z.infer<typeof envSchema>): string {
  if (e.SIM_OPERATORS_FILE) return e.SIM_OPERATORS_FILE
  if (e.NODE_ENV === 'production') throw new Error('SIM_OPERATORS_FILE is required in production')
  return EXAMPLE_OPERATORS_FILE
}

/** Reads and validates the environment once at start-up; fails fast with a readable message. */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Invalid simulator configuration: ${issues}`)
  }
  const e = parsed.data
  const stream = e.SIM_STREAM_URL_TEMPLATE
    ? { kind: e.SIM_STREAM_KIND, urlTemplate: e.SIM_STREAM_URL_TEMPLATE }
    : undefined
  const operatorsSource = resolveOperatorsFile(e)
  return {
    seed: e.SIM_SEED,
    sim: {
      origin: { lat: 12.9716, lon: 77.5946, alt: 0 },
      activeCount: 12,
      reserveCount: 3,
      cruiseAltM: 40,
      commRangeM: 250,
      intentHorizonS: 6,
      geofenceRadiusM: 5000,
      ...(stream ? { stream } : {}),
    },
    sites: resolveSites(e),
    siteTemplate: {
      commRangeM: 250,
      intentHorizonS: 6,
      ...(stream ? { stream } : {}),
      perception: {
        ...(e.SIM_ANOMALY_SPAWN_PER_MIN !== undefined ? { spawnPerMin: e.SIM_ANOMALY_SPAWN_PER_MIN } : {}),
        internalPerDronePerMin: e.SIM_ANOMALY_INTERNAL_PER_MIN,
      },
    },
    operators: loadOperatorsFile(operatorsSource),
    operatorsSource,
    sessionTtlMs: e.SIM_SESSION_TTL_MIN * 60_000,
    mediaDir: e.SIM_MEDIA_DIR,
    server: {
      host: e.SIM_HOST,
      port: e.SIM_PORT,
      allowedOrigins: e.SIM_ALLOWED_ORIGINS.split(',')
        .map((o) => o.trim())
        .filter(Boolean),
      tickHz: 20,
      broadcastHz: 10,
    },
  }
}
