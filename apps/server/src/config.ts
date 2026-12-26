import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { openEmbedded, openPostgres, type Db } from './db/db'
import type { OpenRouterConfig } from './faces/openrouter'
import type { FaceSettings } from './faces/pipeline'

const optional = z.string().trim().transform((v) => v || undefined).optional()
const LOOPBACK = ['127.0.0.1', 'localhost', '::1']

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  SERVER_HOST: z.string().default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(0).max(65_535).default(8790),
  SERVER_ALLOWED_ORIGINS: z.string().default('http://localhost:5180,http://127.0.0.1:5180'),
  SERVER_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  SERVER_SESSION_TTL_MIN: z.coerce.number().int().min(5).max(7 * 24 * 60).default(12 * 60),
  DATABASE_URL: optional,
  DATABASE_ADMIN_URL: optional,
  REDIS_URL: optional,
  OPENROUTER_API_KEY: optional,
  /** Shorter name for the same key. */
  OPENROUTER_KEY: optional,
  OPENROUTER_MODEL: z.string().default('mistralai/mistral-5-flash'),
  OPENROUTER_BASE_URL: z.url().default('https://openrouter.ai/api/v1'),
  FACE_MATCH_THRESHOLD: z.coerce.number().min(0.36).max(0.95).default(0.45),
  FACE_MIN_PIXELS: z.coerce.number().int().min(24).max(400).default(32),
  FACE_SAMPLE_MS: z.coerce.number().int().min(100).max(10_000).default(600),
})

export interface ServerConfig {
  readonly production: boolean
  readonly host: string
  readonly port: number
  readonly allowedOrigins: readonly string[]
  /** Reverse proxies in front of this server. Their X-Forwarded-For entries are believed, nothing else. */
  readonly proxyHops: number
  readonly sessionTtlMs: number
  /** null = embedded development database. */
  readonly database: { readonly appUrl: string; readonly adminUrl: string } | null
  readonly redisUrl: string | null
  readonly openRouter: OpenRouterConfig | null
  readonly faces: FaceSettings
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const parsed = envSchema.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  }
  const e = parsed.data
  const openRouterKey = e.OPENROUTER_API_KEY ?? e.OPENROUTER_KEY
  const production = e.NODE_ENV === 'production'
  if (Boolean(e.DATABASE_URL) !== Boolean(e.DATABASE_ADMIN_URL)) throw new Error('Set DATABASE_URL and DATABASE_ADMIN_URL together')
  // Without a database the server fills in demo accounts whose password is public.
  if (!e.DATABASE_URL && (production || !LOOPBACK.includes(e.SERVER_HOST))) {
    throw new Error('DATABASE_URL and DATABASE_ADMIN_URL are required in production, and whenever other machines can connect')
  }
  return {
    production,
    host: e.SERVER_HOST,
    port: e.SERVER_PORT,
    allowedOrigins: e.SERVER_ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
    proxyHops: e.SERVER_PROXY_HOPS,
    sessionTtlMs: e.SERVER_SESSION_TTL_MIN * 60_000,
    database: e.DATABASE_URL && e.DATABASE_ADMIN_URL ? { appUrl: e.DATABASE_URL, adminUrl: e.DATABASE_ADMIN_URL } : null,
    redisUrl: e.REDIS_URL ?? null,
    openRouter: openRouterKey
      ? { apiKey: openRouterKey, model: e.OPENROUTER_MODEL, baseUrl: e.OPENROUTER_BASE_URL }
      : null,
    faces: { threshold: e.FACE_MATCH_THRESHOLD, minFacePx: e.FACE_MIN_PIXELS, sampleMs: e.FACE_SAMPLE_MS },
  }
}

const EMBEDDED_DIR = fileURLToPath(new URL('../.data/pg', import.meta.url))

export const openDatabase = (config: ServerConfig): Promise<Db> =>
  config.database ? openPostgres(config.database.appUrl, config.database.adminUrl) : openEmbedded(EMBEDDED_DIR)
