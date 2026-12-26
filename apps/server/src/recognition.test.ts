import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Sighting } from '@dronez/contract'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { purgeExpired } from './tenancy/retention'
import { connectDrone, openConsole, picture, startHarness, until, type Harness } from './testing/harness'

let h: Harness
let openRouter: Server
let admin: string
let operator: string
const requests: any[] = []

beforeAll(async () => {
  openRouter = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ auth: req.headers.authorization, ...JSON.parse(body) })
    const answer = { usable: true, realPerson: true, issues: ['motion blur'], scene: 'Red jacket near a fence' }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ model: 'test/vision', choices: [{ message: { content: JSON.stringify(answer) } }] }))
  })
  await new Promise<void>((r) => openRouter.listen(0, '127.0.0.1', r))
  const baseUrl = `http://127.0.0.1:${(openRouter.address() as AddressInfo).port}`
  h = await startHarness({ openRouter: { apiKey: 'test-key', model: 'test/vision', baseUrl } })
  admin = await h.login('demo', 'admin')
  operator = await h.login('demo', 'operator')
})
afterAll(async () => {
  await h.close()
  openRouter.close()
})

const enrolment = async (id: string, color: string, over: object = {}) => ({
  id, watchlistId: 'trespass', legalBasis: 'Trespass notice 12/2026', expiresInDays: 30,
  photo: (await picture(color)).toString('base64'), ...over,
})

describe('enrolment', () => {
  it('is for admins, with a reason, a usable photo and an unused reference', async () => {
    const post = async (token: string, body: unknown) => (await h.api('/api/subjects', { token, body })).status
    expect(await post(operator, await enrolment('WL-1', '#ff0000'))).toBe(403)
    expect(await post(admin, await enrolment('WL-1', '#ff0000', { legalBasis: '' }))).toBe(400)
    expect(await post(admin, await enrolment('WL-1', '#ff0000', { photo: Buffer.from('nope').toString('base64') }))).toBe(422)
    expect(await post(admin, await enrolment('WL-1', '#00ff00'))).toBe(422)
    expect(await post(admin, await enrolment('WL-1', '#ff0000', { watchlistId: 'other' }))).toBe(404)
    expect(await post(admin, await enrolment('WL-1', '#ff0000'))).toBe(201)
    expect(await post(admin, await enrolment('WL-1', '#ff0000'))).toBe(409)
    const { subjects } = (await h.api('/api/subjects', { token: admin })).body
    expect(subjects).toMatchObject([{ id: 'WL-1', watchlistName: 'Trespass notice', createdBy: 'admin' }])
    expect((await h.api('/api/watchlists', { token: admin })).body.watchlists).toEqual([{ id: 'trespass', name: 'Trespass notice', subjects: 1 }])
  })
})

describe('a face in the video', () => {
  it('is sampled, matched, pushed live, assessed and reviewed; strangers leave no trace', async () => {
    const console_ = await openConsole(h.server.port, operator, 'blr-perimeter')
    const drone = await connectDrone(h.server.port)
    let frame = await picture('#0000ff')
    const timer = setInterval(() => {
      drone.report()
      drone.send(frame)
    }, 100)
    const face = () => console_.last('snapshot')?.detections.find((d) => d.label === 'face')
    try {
      // A stranger: seen, checked, not stored.
      const stranger = await until(() => (face()?.face ? face() : null), 'the stranger to be checked')
      expect(stranger).toMatchObject({ severity: 'info', face: { status: 'no_match' } })
      expect((await h.api('/api/sites/blr-perimeter/sightings', { token: operator })).body.sightings).toEqual([])

      frame = await picture('#ff0000')
      const { sighting } = await until(() => console_.last('sighting'), 'a sighting')
      expect(sighting).toMatchObject({ siteId: 'blr-perimeter', droneId: 'UAV-01', subjectId: 'WL-1', status: 'pending', list: 'Trespass notice' })
      expect(sighting.samples).toBeGreaterThanOrEqual(3)
      expect(sighting.position).not.toBeNull()
      const live = await until(() => (face()?.face?.status === 'match' ? face() : null), 'the match on the picture')
      expect(live).toMatchObject({ severity: 'critical', face: { review: 'pending', sightingId: sighting.id } })

      // OpenRouter: quality check only, zero retention, after the alert.
      const assessed = await until(() => console_.last('sighting')?.sighting.assessment, 'the assessment')
      expect(assessed).toMatchObject({ usable: true, issues: ['motion blur'], model: 'test/vision' })
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ auth: 'Bearer test-key', provider: { zdr: true, data_collection: 'deny' } })
      expect(JSON.stringify(requests[0])).not.toContain('WL-1')

      const hosur = await h.login('demo', 'hosur')
      const acme = await h.login('acme', 'operator')
      for (const kind of ['image/original', 'image/enhanced', 'reference']) {
        const image = await h.api(`/api/sightings/${sighting.id}/${kind}`, { token: operator })
        expect([image.status, image.headers.get('content-type'), image.bytes[0]]).toEqual([200, 'image/jpeg', 0xff])
        for (const token of [hosur, acme]) expect((await h.api(`/api/sightings/${sighting.id}/${kind}`, { token })).status).toBe(404)
      }
      const review = (token: string, status: string) => h.api(`/api/sightings/${sighting.id}/review`, { token, body: { status } })
      expect((await review(await h.login('demo', 'viewer'), 'confirmed')).status).toBe(403)
      expect((await review(acme, 'confirmed')).status).toBe(404)
      expect((await review(operator, 'maybe')).status).toBe(400)
      expect((await review(operator, 'rejected')).body.sighting).toMatchObject({ status: 'rejected', reviewedBy: 'operator' })
      expect((await review(admin, 'confirmed')).status).toBe(409)
      const after = await until(() => (face()?.face?.review === 'rejected' ? face() : null), 'the decision to show')
      expect(after.severity).toBe('info')

      // Still in view, already judged: no second alert.
      const { sightings } = (await h.api('/api/sites/blr-perimeter/sightings', { token: operator })).body
      expect(sightings.map((s: Sighting) => s.id)).toEqual([sighting.id])
    } finally {
      clearInterval(timer)
      drone.ws.terminate()
      console_.ws.terminate()
    }
  })
})

describe('forgetting', () => {
  it('deletes a person together with their sightings, and purges whoever has expired', async () => {
    expect((await h.api('/api/subjects/WL-1', { token: admin, method: 'DELETE' })).status).toBe(200)
    expect((await h.api('/api/subjects/WL-1', { token: admin, method: 'DELETE' })).status).toBe(404)
    expect((await h.api('/api/sites/blr-perimeter/sightings', { token: operator })).body.sightings).toEqual([])
    await h.api('/api/subjects', { token: admin, body: await enrolment('WL-2', '#ff0000') })
    await h.db.system((q) => q(`UPDATE subjects SET expires_at = now() - interval '1 day'`))
    await purgeExpired(h.db)
    expect((await h.api('/api/subjects', { token: admin })).body.subjects).toEqual([])
  })
})
