import {
  apiErrorSchema,
  findFacesResponseSchema,
  loginResponseSchema,
  sessionResponseSchema,
  sitesResponseSchema,
  videoTicketResponseSchema,
  mediaListResponseSchema,
  mediaTicketResponseSchema,
  reviewRequestSchema,
  sightingSchema,
  sightingsResponseSchema,
  subjectsResponseSchema,
  watchlistsResponseSchema,
  type EnrolRequest,
  type FoundFace,
  type Sighting,
  type Subject,
  type Watchlist,
  type MediaClip,
  type LoginResponse,
  type Operator,
  type Site,
} from '@dronez/contract'
import { z } from 'zod'

/** Thrown for any failed API call; `status` 401 means "sign in again". */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(base: string, path: string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } })
  } catch {
    throw new ApiError('Cannot reach the swarm server. Is it running?', 0)
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const parsed = apiErrorSchema.safeParse(body)
    throw new ApiError(parsed.success ? parsed.data.error : `Request failed (${res.status})`, res.status)
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new ApiError('Unexpected response from the server', res.status)
  return parsed.data
}

const okSchema = z.object({ ok: z.literal(true) })
const reviewedSchema = z.object({ sighting: sightingSchema })

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

export const api = (base: string) => ({
  login: (tenant: string, username: string, password: string): Promise<LoginResponse> =>
    request(base, '/api/login', loginResponseSchema, {
      method: 'POST',
      body: JSON.stringify({ tenant, username, password }),
    }),
  session: (token: string): Promise<{ operator: Operator; expiresAt: number }> =>
    request(base, '/api/session', sessionResponseSchema, { headers: bearer(token) }),
  sites: async (token: string): Promise<readonly Site[]> =>
    (await request(base, '/api/sites', sitesResponseSchema, { headers: bearer(token) })).sites,
  videoTicket: (
    token: string,
    siteId: string,
    droneId: string,
  ): Promise<{ ticket: string; url: string; expiresAt: number }> =>
    request(base, '/api/video/ticket', videoTicketResponseSchema, {
      method: 'POST',
      headers: bearer(token),
      body: JSON.stringify({ siteId, droneId }),
    }),
  mediaClips: async (token: string): Promise<readonly MediaClip[]> =>
    (await request(base, '/api/media', mediaListResponseSchema, { headers: bearer(token) })).clips,
  mediaTicket: (token: string, clipId: string): Promise<{ url: string; expiresAt: number }> =>
    request(base, '/api/media/ticket', mediaTicketResponseSchema, {
      method: 'POST',
      headers: bearer(token),
      body: JSON.stringify({ clipId }),
    }),
  sightings: async (token: string, siteId: string): Promise<readonly Sighting[]> =>
    (await request(base, `/api/sites/${siteId}/sightings`, sightingsResponseSchema, { headers: bearer(token) })).sightings,
  reviewSighting: async (token: string, id: string, status: z.infer<typeof reviewRequestSchema>['status']): Promise<Sighting> =>
    (
      await request(base, `/api/sightings/${id}/review`, reviewedSchema, {
        method: 'POST',
        headers: bearer(token),
        body: JSON.stringify({ status }),
      })
    ).sighting,
  /** Pictures need the session header, so they are fetched rather than linked. */
  sightingImage: async (token: string, id: string, kind: 'image/original' | 'image/enhanced' | 'reference'): Promise<Blob> => {
    const res = await fetch(`${base}/api/sightings/${id}/${kind}`, { headers: bearer(token) })
    if (!res.ok) throw new ApiError('Picture unavailable', res.status)
    return res.blob()
  },
  watchlists: async (token: string): Promise<readonly Watchlist[]> =>
    (await request(base, '/api/watchlists', watchlistsResponseSchema, { headers: bearer(token) })).watchlists,
  subjects: async (token: string): Promise<readonly Subject[]> =>
    (await request(base, '/api/subjects', subjectsResponseSchema, { headers: bearer(token) })).subjects,
  enrol: async (token: string, body: EnrolRequest): Promise<void> =>
    void (await request(base, '/api/subjects', okSchema, { method: 'POST', headers: bearer(token), body: JSON.stringify(body) })),
  /** Compares every face in one JPEG with these people from the watchlist. */
  findInPicture: async (token: string, ids: readonly string[], jpeg: Blob, signal: AbortSignal): Promise<readonly FoundFace[]> =>
    (
      await request(base, `/api/subjects/find?${ids.map((i) => `id=${encodeURIComponent(i)}`).join('&')}`, findFacesResponseSchema, {
        method: 'POST',
        headers: { ...bearer(token), 'Content-Type': 'image/jpeg' },
        body: jpeg,
        signal,
      })
    ).faces,
  subjectPhoto: async (token: string, id: string): Promise<Blob> => {
    const res = await fetch(`${base}/api/subjects/${encodeURIComponent(id)}/photo`, { headers: bearer(token) })
    if (!res.ok) throw new ApiError('Photo unavailable', res.status)
    return res.blob()
  },
  removeSubject: async (token: string, id: string): Promise<void> =>
    void (await request(base, `/api/subjects/${encodeURIComponent(id)}`, okSchema, {
      method: 'DELETE',
      // Fastify rejects an empty body that claims to be JSON.
      headers: bearer(token),
      body: '{}',
    })),
  logout: async (token: string): Promise<void> => {
    await fetch(`${base}/api/logout`, { method: 'POST', headers: bearer(token) }).catch(() => undefined)
  },
})

export type Api = ReturnType<typeof api>
