import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from './config'
import { distanceM, locateOnGround } from './drones/geo'
import { alignFace, fitSimilarity } from './faces/align'
import { createAssessor } from './faces/openrouter'
import { addSample, decide, matchTrack, sampleQuality, type FaceSample, type FaceTrack } from './faces/tracks'
import { faceAt } from './faces/pipeline'
import { decodeFaces, YUNET_SIZE, type FaceBox } from './faces/yunet'
import { composeSnapshot, DEFAULT_CONSTRAINTS, summarise, type DroneState } from './live/state'
import { toTelemetry } from './drones/normalise'
import { TELEMETRY } from './testing/harness'

const box = (x: number, nose = 50): FaceBox => ({
  x, y: 0, w: 100, h: 100, score: 1,
  landmarks: [{ x: x + 30, y: 30 }, { x: x + 70, y: 30 }, { x: x + nose, y: 50 }, { x: x + 35, y: 75 }, { x: x + 65, y: 75 }],
})
const sample = (subjectId: string | null, similarity = 0.7, quality = 0.5): FaceSample => ({
  at: 0, quality, hit: subjectId ? { subjectId, list: 'L', similarity } : null, crops: { original: Buffer.alloc(0), enhanced: Buffer.alloc(0) },
})

describe('match decision', () => {
  it('needs three agreeing looks above the threshold', () => {
    expect(decide([sample('A'), sample('A')], 0.45)).toBeNull()
    expect(decide([sample(null), sample(null), sample(null)], 0.45)).toBeNull()
    expect(decide([sample('A'), sample('A'), sample('A')], 0.45)).toMatchObject({ matched: true, hit: { subjectId: 'A' } })
    expect(decide([sample('A', 0.3), sample('A', 0.3), sample('A', 0.4)], 0.45)?.matched).toBe(false)
  })
  it('does not match when the looks disagree about who it is', () => {
    const mixed = [sample('A'), sample('A'), sample('A'), sample('B'), sample('B'), sample('C')]
    expect(decide(mixed, 0.45)?.matched).toBe(false)
  })
  it('keeps the best eight samples', () => {
    const kept = Array.from({ length: 12 }, (_, i) => sample('A', 0.5, i / 12)).reduce(addSample, [] as readonly FaceSample[])
    expect(kept).toHaveLength(8)
    expect(Math.min(...kept.map((s) => s.quality))).toBeCloseTo(4 / 12)
  })
  it('does not swap two people who cross paths', () => {
    const track = (seq: number, x: number, embedding: number[]): FaceTrack => ({ seq, box: box(x), embedding, firstAt: 0, lastAt: 0, samples: [] })
    const tracks = [track(1, 0, [1, 0]), track(2, 200, [0, 1])]
    expect(matchTrack(tracks, box(200), [1, 0])?.seq).toBe(1)
    expect(matchTrack(tracks, box(0), [-1, 0])).toBeNull()
  })
  it('scores a frontal face above a turned one', () => {
    expect(sampleQuality(box(0))).toBeGreaterThan(sampleQuality(box(0, 68)))
  })
})

describe('face geometry', () => {
  it('decodes detector output into source pixels and drops duplicates', () => {
    const cells = (s: number) => (YUNET_SIZE / s) ** 2
    const outputs = Object.fromEntries(
      [8, 16, 32].flatMap((s) => [
        [`cls_${s}`, { data: new Float32Array(cells(s)) }], [`obj_${s}`, { data: new Float32Array(cells(s)) }],
        [`bbox_${s}`, { data: new Float32Array(cells(s) * 4) }], [`kps_${s}`, { data: new Float32Array(cells(s) * 10) }],
      ]),
    )
    ;[21, 22].forEach((i) => {
      outputs.cls_32!.data[i] = 1
      outputs.obj_32!.data[i] = 1
      outputs.bbox_32!.data[i * 4 + 2] = Math.log(4)
      outputs.bbox_32!.data[i * 4 + 3] = Math.log(4)
    })
    const faces = decodeFaces(outputs, 0.5)
    expect(faces).toHaveLength(1)
    expect(faces[0]!.x).toBeCloseTo(64 - 128, 3) // cell (1,1), stride 32, scale 0.5
    expect(faces[0]!.y).toBeCloseTo(64 - 128, 3)
    expect(faces[0]!.w).toBeCloseTo(256)
    expect(() => decodeFaces({}, 1)).toThrow(/missing/)
  })
  it('recovers a known rotation, scale and shift', () => {
    const from = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]
    const to = from.map((p) => ({ x: -2 * p.y + 5, y: 2 * p.x + 7 }))
    const m = fitSimilarity(from, to)
    expect([m.a, m.b, m.tx, m.ty].map((v) => Number(v.toFixed(6)))).toEqual([0, 2, 5, 7])
    expect(() => fitSimilarity([{ x: 1, y: 1 }, { x: 1, y: 1 }], to)).toThrow(/degenerate/)
  })
  it('puts the eyes where the embedding model expects them', () => {
    const data = new Uint8Array(200 * 200 * 3)
    data.fill(255, (60 * 200 + 60) * 3, (60 * 200 + 60) * 3 + 3)
    const landmarks = [{ x: 60, y: 60 }, { x: 95, y: 60 }, { x: 77.6, y: 80 }, { x: 63, y: 100.5 }, { x: 92, y: 100.5 }]
    const out = alignFace({ data, width: 200, height: 200 }, landmarks)
    const brightest = out.data.reduce((best, v, i) => (v > out.data[best]! ? i : best), 0)
    const pixel = Math.floor(brightest / 3)
    expect(Math.abs((pixel % 112) - 38)).toBeLessThanOrEqual(1)
    expect(Math.abs(Math.floor(pixel / 112) - 52)).toBeLessThanOrEqual(1)
  })
})

describe('ground position estimate', () => {
  const t = { ...TELEMETRY, position: { lat: 12, lon: 77, alt: 30 }, headingDeg: 0, motorHealth: 1 }
  it('looks ahead by the tangent of the tilt, along heading plus pan', () => {
    const north = locateOnGround(t, 0.5, 0.5, 4 / 3)!
    expect(distanceM(t.position, north)).toBeCloseTo(30, 0)
    expect(north.lat).toBeGreaterThan(12)
    const east = locateOnGround({ ...t, gimbal: { pitchDeg: 45, yawOffsetDeg: 90 } }, 0.5, 0.5, 4 / 3)!
    expect(east.lon).toBeGreaterThan(77)
    expect(east.lat).toBeCloseTo(12, 6)
    const right = locateOnGround({ ...t, gimbal: { pitchDeg: 90, yawOffsetDeg: 0 } }, 1, 0.5, 4 / 3)!
    expect(distanceM(t.position, right)).toBeCloseTo(30 * Math.tan((42 * Math.PI) / 180), 0)
    expect(right.lon).toBeGreaterThan(77)
  })
  it('gives nothing near the horizon or on the ground', () => {
    expect(locateOnGround({ ...t, gimbal: { pitchDeg: 10, yawOffsetDeg: 0 } }, 0.5, 0, 4 / 3)).toBeNull()
    expect(locateOnGround({ ...t, position: { ...t.position, alt: 0 } }, 0.5, 0.5, 4 / 3)).toBeNull()
  })
})

describe('site picture', () => {
  const state = (over: object, at = 10_000): DroneState => ({
    droneId: 'UAV-01', epoch: 1, at, detections: [], telemetry: toTelemetry('UAV-01', { ...TELEMETRY, motorHealth: 1, ...over }, true),
  })
  const compose = (states: DroneState[], now = 10_100) =>
    composeSnapshot({ base: { lat: 0, lon: 0, alt: 0 }, states, constraints: DEFAULT_CONSTRAINTS, target: null, reviews: new Map(), now })
  it('raises health alerts with a way home, worst first', () => {
    const s = compose([state({ battery: 10, gpsErrorM: 7, motorHealth: 0.3 })])
    expect(s.alerts.map((a) => [a.kind, a.severity])).toEqual([['low_battery', 'critical'], ['motor_degradation', 'critical'], ['gps_drift', 'warning']])
    expect(s.alerts[0]?.action?.command).toEqual({ type: 'return_to_base', droneId: 'UAV-01' })
    expect(s.healthScore).toBe(0)
  })
  it('stays quiet about a parked or healthy drone, and about vitals it never got', () => {
    expect(compose([state({ role: 'reserve', battery: 5 })]).alerts).toEqual([])
    expect(compose([state({ motorHealth: undefined })])).toMatchObject({ alerts: [], healthScore: 100 })
  })
  it('counts only drones in contact', () => {
    expect(summarise([state({}), state({ role: 'reserve' }), state({}, 1)], 10_100)).toMatchObject({ activeDrones: 1, reserveDrones: 1 })
    expect(compose([state({}, 10_000)], 200_000).alerts[0]?.message).toBe('No contact for 3 min')
  })
})

describe('configuration', () => {
  it('fails closed in production and names bad settings', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/)
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x' })).toThrow(/together/)
    expect(() => loadConfig({ FACE_MATCH_THRESHOLD: '0.1' })).toThrow(/FACE_MATCH_THRESHOLD/)
    expect(loadConfig({ OPENROUTER_API_KEY: '' }).openRouter).toBeNull()
  })
  it('accepts OPENROUTER_KEY as a shorter name, with OPENROUTER_API_KEY winning', () => {
    expect(loadConfig({ OPENROUTER_KEY: 'short' }).openRouter?.apiKey).toBe('short')
    expect(loadConfig({ OPENROUTER_KEY: 'short', OPENROUTER_API_KEY: 'full' }).openRouter?.apiKey).toBe('full')
  })
})

describe('OpenRouter client', () => {
  it('sends no sampling settings: with require_parameters they leave no provider to route to', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 500 }))
    await expect(createAssessor({ apiKey: 'k', model: 'm', baseUrl: 'http://x' })(Buffer.from('x'))).rejects.toThrow()
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    fetchMock.mockRestore()
    expect(body).not.toHaveProperty('temperature')
    expect(body.provider).toEqual({ zdr: true, data_collection: 'deny', require_parameters: true })
  })
  it('reports the status, never the response, when a call fails', async () => {
    const assess = createAssessor({ apiKey: 'k', model: 'm', baseUrl: 'http://x' })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('secret detail', { status: 402 }))
    await expect(assess(Buffer.from('x'))).rejects.toThrow(/^OpenRouter returned HTTP 402$/)
    fetchMock.mockRestore()
  })
})

describe('an old picture of an offline drone', () => {
  it('is not shown as a current alert', () => {
    const detection: DroneState['detections'][number] = {
      id: 'UAV-01:face-1', label: 'face', sensor: 'eo', severity: 'critical', confidence: 0.9, observers: [], corroboration: 'single',
      confirmedBy: ['UAV-01'], status: 'tracking', firstSeenS: 1, lastSeenS: 1,
    }
    const telemetry: DroneState['telemetry'] = {
      id: 'UAV-01', role: 'active', position: { lat: 0, lon: 0, alt: 1 }, speedMps: 0, headingDeg: 0, battery: 90, gpsErrorM: 1,
      motorHealth: 1, intent: [], gimbal: { pitchDeg: 0, yawOffsetDeg: 0 },
    }
    const at = (ago: number) =>
      composeSnapshot({
        base: { lat: 0, lon: 0, alt: 0 }, constraints: DEFAULT_CONSTRAINTS, target: null, reviews: new Map(), now: 1e12,
        states: [{ droneId: 'UAV-01', epoch: 1, at: 1e12 - ago, telemetry, detections: [detection] }],
      }).detections.map((d) => d.status)
    expect(at(10_000)).toEqual(['lost'])
    expect(at(120_000)).toEqual([])
  })
})

describe('the enhanced crop of a face in a crowd', () => {
  const image = { width: 400, height: 400, data: Buffer.alloc(0) }
  const face = (x: number, y: number, score: number): FaceBox => ({ x, y, w: 200, h: 200, score, landmarks: [] })
  it('uses the face it was made for, not a clearer neighbour', () => {
    const spot = { x: 0.5, y: 0.5, size: 0.5 }
    const own = face(105, 98, 0.7)
    expect(faceAt([face(260, 90, 0.99), own], image, spot)).toBe(own)
    expect(faceAt([face(260, 90, 0.99)], image, spot)).toBeUndefined()
  })
})
