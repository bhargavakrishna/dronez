import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { loginRequestSchema, type LoginResponse, type OperatorRole } from '@dronez/contract'
import type { z } from 'zod'
import { hashToken, type Auth, type Principal } from '../auth/sessions'
import type { Db } from '../db/db'
import type { FaceEngine } from '../faces/engine'
import type { Bus } from '../live/bus'
import { createKeyedLimiter } from '../live/rateLimit'
import { logger } from '../logger'
import { audit } from '../tenancy/audit'
import { registerRecognitionRoutes } from './recognition'
import { registerSiteRoutes } from './sites'
import { registerVideoRoutes } from './video'

/** An error whose message is safe to show the operator. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

export interface AppDeps {
  readonly db: Db
  readonly bus: Bus
  readonly auth: Auth
  readonly engine: FaceEngine | null
  readonly allowedOrigins: readonly string[]
  readonly proxyHops: number
}

export interface RouteContext extends AppDeps {
  /** The signed-in user, or a 401/403. Every route except sign-in and the ticketed stream calls this. */
  require(req: FastifyRequest, ...roles: OperatorRole[]): Promise<Principal>
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  throw new HttpError(400, `Invalid request${issue?.path.length ? `: check "${issue.path.join('.')}"` : ''}`)
}

function registerSession(app: FastifyInstance, { db, auth, require }: RouteContext): void {
  // Strict per account and address, so an attacker elsewhere cannot lock the real operator out;
  // looser per account alone, so one account cannot be guessed at from many addresses.
  const fromAddress = createKeyedLimiter(10, 1 / 15)
  const fromAnywhere = createKeyedLimiter(100, 1 / 3)

  app.post('/api/login', { config: { rateLimit: { max: 30, timeWindow: 60_000 } } }, async (req): Promise<LoginResponse> => {
    const { tenant, username, password } = parseBody(loginRequestSchema, req.body)
    if (!tenant) throw new HttpError(400, 'Organisation is required')
    const account = `${tenant}/${username}`
    if (!fromAddress(`${account}@${req.ip}`) || !fromAnywhere(account)) throw new HttpError(429, 'Too many sign-in attempts. Wait a minute and try again.')
    const result = await auth.login(tenant, username, password)
    if (!result) {
      logger.warn('Failed sign-in', { tenant, username })
      throw new HttpError(401, 'Invalid organisation, username or password')
    }
    const { principal, token } = result
    await db.tenant(principal.tenantId, (q) => audit(q, principal.tenantId, username, 'sign_in'))
    return { token, operator: principal.operator, expiresAt: principal.expiresAt }
  })
  app.post('/api/logout', async (req) => {
    const token = bearer(req)
    if (token) await auth.logout(hashToken(token))
    return { ok: true }
  })
  app.get('/api/session', async (req) => {
    const p = await require(req)
    return { operator: p.operator, expiresAt: p.expiresAt }
  })
}

const bearer = (req: FastifyRequest): string | null => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null

function applyBrowserPolicy(app: FastifyInstance, allowedOrigins: readonly string[]): void {
  app.addHook('onRequest', async (req, reply) => {
    void reply.headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
    const origin = req.headers.origin
    if (!origin) return
    if (!allowedOrigins.includes(origin)) throw new HttpError(403, 'Origin not allowed')
    void reply.headers({
      'Access-Control-Allow-Origin': origin, Vary: 'Origin',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE',
    })
    if (req.method === 'OPTIONS') return reply.code(204).send()
  })
}

function handleError(error: unknown, _req: FastifyRequest, reply: FastifyReply): void {
  const status = (error as { statusCode?: number }).statusCode ?? 500
  if (status >= 500) logger.error('Request failed', { error: error instanceof Error ? error.message : String(error) })
  const known = error instanceof HttpError
  const fallback = status === 429 ? 'Too many requests. Wait a minute and try again.' : status === 413 ? 'Request too large' : 'Request failed'
  void reply.code(status).send({ error: known ? error.message : fallback })
}

export async function createApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ bodyLimit: 16 * 1024, trustProxy: (_address, hop) => hop < deps.proxyHops, forceCloseConnections: true })
  app.setErrorHandler(handleError)
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'Not found' }))
  applyBrowserPolicy(app, deps.allowedOrigins)
  await app.register(rateLimit, { max: 600, timeWindow: 60_000 })
  const context: RouteContext = {
    ...deps,
    async require(req, ...roles) {
      const token = bearer(req)
      const principal = token ? await deps.auth.resolve(hashToken(token)) : null
      if (!principal) throw new HttpError(401, 'Sign in required')
      if (roles.length > 0 && !roles.includes(principal.operator.role)) throw new HttpError(403, 'Your account cannot do this')
      // Admin-only tools cover the whole organisation, including sites other command centres own.
      if (roles.every((r) => r === 'admin') && roles.length > 0 && principal.centerId) {
        throw new HttpError(403, 'Only an organisation-wide admin can do this')
      }
      return principal
    },
  }
  app.get('/healthz', async () => {
    await deps.db.system((q) => q('SELECT 1'))
    return { ok: true }
  })
  registerSession(app, context)
  registerSiteRoutes(app, context)
  registerVideoRoutes(app, context)
  registerRecognitionRoutes(app, context)
  return app
}
