import { detectionSchema } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { createRng } from '../math/rng'
import { vec3 } from '../math/vector'
import { createEngine } from '../swarm/engine'
import type { SimConfig } from '../swarm/swarm'
import { DEFAULT_INTERNAL_CATALOG, type InternalAnomalyProfile } from './catalog'
import { parseCatalog } from './catalogFile'
import { internalToDetection, stepInternal } from './internal'
import { DEFAULT_PERCEPTION } from './perception'
import { expireObjects, spawnObject } from './world'

const always = () => 0
const profile: InternalAnomalyProfile = {
  label: 'anything goes',
  sensor: 'imu',
  severity: 'warning',
  durationS: [10, 10],
  confidence: [0.8, 0.8],
  ranges: { rmsG: [2, 2] },
}

describe('on-board anomalies', () => {
  it('raises anomalies on airborne drones and ends them after their duration', () => {
    const s1 = stepInternal({ active: [], nextSeq: 1 }, ['UAV-01'], [profile], 1, 5, 0.1, always)
    expect(s1.active.map((a) => [a.id, a.droneId, a.endS])).toEqual([['anom-1', 'UAV-01', 15]])
    expect(stepInternal(s1, ['UAV-01'], [], 0, 15.1, 0.1, always).active).toEqual([])
  })

  it('never doubles the same anomaly on one drone, and clears it when the drone lands', () => {
    const s1 = stepInternal({ active: [], nextSeq: 1 }, ['UAV-01'], [profile], 1, 0, 0.1, always)
    const s2 = stepInternal(s1, ['UAV-01'], [profile], 100, 1, 0.1, always)
    expect(s2.active).toHaveLength(1)
    expect(stepInternal(s2, [], [profile], 1, 2, 0.1, always).active).toEqual([])
  })

  it('maps to a contract-valid, non-imaging, non-geolocated detection', () => {
    const [a] = stepInternal({ active: [], nextSeq: 1 }, ['UAV-02'], [profile], 1, 3, 0.1, always).active
    const d = internalToDetection(a!, 4)
    expect(detectionSchema.safeParse(d).success).toBe(true)
    expect(d.position).toBeUndefined()
    expect(d.observers[0]?.bbox).toBeUndefined()
    expect(d.attributes).toEqual({ rmsG: 2 })
    expect(d.lastSeenS).toBe(4)
    const bare = internalToDetection({ ...a!, attributes: {} }, 4)
    expect(bare.attributes).toBeUndefined()
  })
})

describe('ground anomaly churn', () => {
  it('spawns near a point with a lifetime, and expires on time', () => {
    const o = spawnObject(
      DEFAULT_PERCEPTION.catalog,
      { id: 'obj-99', near: vec3(100, 100, 0), timeS: 10, ttlS: [30, 30] },
      createRng(2),
    )
    expect(o?.expiresAtS).toBe(40)
    expect(Math.hypot(o!.position.x - 100, o!.position.y - 100)).toBeLessThanOrEqual(70)
    expect(expireObjects([o!], 39)).toHaveLength(1)
    expect(expireObjects([o!], 40)).toHaveLength(0)
    expect(spawnObject([], { id: 'x', near: vec3(), timeS: 0, ttlS: [1, 1] }, createRng(1))).toBeNull()
  })
})

describe('simulator anomaly stream', () => {
  const config: SimConfig = {
    origin: { lat: 12.97, lon: 77.59, alt: 0 },
    activeCount: 8,
    reserveCount: 2,
    cruiseAltM: 40,
    commRangeM: 250,
    intentHorizonS: 6,
    geofenceRadiusM: 5000,
  }

  it('keeps producing fresh ground and on-board anomalies over time', () => {
    const busy = { ...DEFAULT_PERCEPTION, objectCount: 0, seedNearCount: 0, spawnPerMin: 30, internalPerDronePerMin: 6 }
    const engine = createEngine(config, 11, busy)
    Array.from({ length: 20 * 90 }).forEach(() => engine.step(0.05)) // 90 s
    const { detections } = engine.snapshot()
    expect(detections.some((d) => d.id.startsWith('anom-'))).toBe(true)
    expect(detections.some((d) => d.id.startsWith('trk-'))).toBe(true)
    detections.forEach((d) => expect(detectionSchema.safeParse(d).success).toBe(true))
  })

  it('goes quiet when both sources are disabled and the scene is empty', () => {
    const off = { ...DEFAULT_PERCEPTION, objectCount: 0, seedNearCount: 0, spawnPerMin: 0, internalPerDronePerMin: 0 }
    const engine = createEngine(config, 11, off)
    Array.from({ length: 600 }).forEach(() => engine.step(0.05))
    expect(engine.snapshot().detections).toEqual([])
  })
})

describe('custom catalog file', () => {
  it('accepts any labels and fills defaults', () => {
    const c = parseCatalog(
      JSON.stringify({
        ground: [{ label: 'gas leak', sensor: 'thermal', severity: 'critical', sizeM: 8 }],
        internal: [
          { label: 'esc fault', sensor: 'esc', severity: 'warning', durationS: [1, 2], confidence: [0.5, 0.9] },
        ],
      }),
      'test',
    )
    expect(c.ground?.[0]).toMatchObject({ label: 'gas leak', speedMps: 0, visibility: 0.8 })
    expect(c.internal?.[0]?.label).toBe('esc fault')
  })

  it('rejects bad JSON, markup labels and inverted ranges with readable errors', () => {
    expect(() => parseCatalog('{', 'x.json')).toThrow(/not valid JSON/)
    expect(() =>
      parseCatalog(JSON.stringify({ ground: [{ label: '<b>', sensor: 'eo', severity: 'info', sizeM: 1 }] }), 'x.json'),
    ).toThrow(/ground\.0\.label/)
    const inverted = { internal: [{ ...DEFAULT_INTERNAL_CATALOG[0], durationS: [9, 1] }] }
    expect(() => parseCatalog(JSON.stringify(inverted), 'x.json')).toThrow(/durationS/)
  })
})

describe('loadCatalogFile', () => {
  it('reads the shipped example and names a missing file', async () => {
    const { loadCatalogFile } = await import('./catalogFile')
    expect(
      loadCatalogFile(new URL('../../anomalies.example.json', import.meta.url).pathname).ground?.length,
    ).toBeGreaterThan(0)
    expect(() => loadCatalogFile('/nonexistent/catalog.json')).toThrow(/Cannot read anomaly catalog/)
  })
})
