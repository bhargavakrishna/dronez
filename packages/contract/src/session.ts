import { z } from 'zod'

/** Operator login, sessions and sites (places of work). Shared by the server and the console. */

export const operatorRoleSchema = z.enum(['viewer', 'operator', 'admin'])

export const operatorSchema = z.object({
  username: z.string().regex(/^[a-z0-9._-]{2,64}$/),
  displayName: z.string().min(1).max(80),
  role: operatorRoleSchema,
})

export const loginRequestSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(256),
  /** Organisation (tenant). Required by the multi-tenant server; the simulator ignores it. */
  tenant: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/).optional(),
})

export const loginResponseSchema = z.object({
  token: z.string().min(32).max(128),
  operator: operatorSchema,
  /** Epoch milliseconds. */
  expiresAt: z.number().int().positive(),
})

export const sessionResponseSchema = z.object({ operator: operatorSchema, expiresAt: z.number().int().positive() })

/** What kind of work a site's swarm does. `kind` is an id; `label` is for people. */
export const missionSchema = z.object({
  kind: z.string().regex(/^[a-z0-9-]{2,40}$/),
  label: z.string().min(1).max(60),
})

export const siteSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(1).max(80),
  description: z.string().max(240),
  mission: missionSchema,
  location: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }),
  activeDrones: z.number().int().min(0),
  reserveDrones: z.number().int().min(0),
  /** Live counts so the picker can show which sites need attention. */
  liveDetections: z.number().int().min(0),
  healthScore: z.number().min(0).max(100),
})

export const sitesResponseSchema = z.object({ sites: z.array(siteSchema) })

export const apiErrorSchema = z.object({ error: z.string() })

/** First frame on a live connection: who you are and where you are connected. */
export const welcomeMessageSchema = z.object({
  type: z.literal('welcome'),
  site: siteSchema,
  operator: operatorSchema,
})

/** WebSocket sub-protocol carrying the session token (keeps it out of URLs and logs). */
export const WS_PROTOCOL = 'dronez.v1'
export const WS_TOKEN_PREFIX = 'bearer.'
/** Close codes the console reacts to. */
export const WS_CLOSE = { unauthorized: 4401, unknownSite: 4404 } as const

/** Single-use ticket to open one drone's simulated camera stream (MJPEG). */
export const videoTicketResponseSchema = z.object({
  ticket: z.string().min(16).max(128),
  expiresAt: z.number().int().positive(),
  /** Same-origin path; append `&mode=eo|thermal`. */
  url: z.string().regex(/^\/api\/video\/stream\?ticket=[\w%-]+$/),
})

/** A recorded video clip the server can play as real footage (e.g. a licensed drone clip). */
export const mediaClipSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  title: z.string().min(1).max(120),
  /** Attribution the licence requires, shown on the picture. */
  credit: z.string().min(1).max(160),
  license: z.string().min(1).max(60),
  sourceUrl: z
    .string()
    .max(400)
    .regex(/^https:\/\//),
})

export const mediaListResponseSchema = z.object({ clips: z.array(mediaClipSchema).max(100) })

/** Reusable for its lifetime (a <video> makes many range requests), bound to the session. */
export const mediaTicketResponseSchema = z.object({
  expiresAt: z.number().int().positive(),
  url: z.string().regex(/^\/api\/media\/stream\?ticket=[\w%-]+$/),
})
