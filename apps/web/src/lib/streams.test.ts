import type { Alert, Detection, DroneTelemetry, SnapshotMessage } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import {
  corroborationText,
  faceTag,
  faceText,
  formatAge,
  formatAttribute,
  formatConfidence,
  hitsByDrone,
  rankFeeds,
  summarizeDetections,
  toLocalMeters,
} from './detections'
import { appendEvents, diffEvents } from './events'
import { appendHistory } from './history'
import { sparkline } from './sparkline'

const drone = (id: string, role: DroneTelemetry['role'] = 'active', battery = 90): DroneTelemetry => ({
  id,
  role,
  position: { lat: 0, lon: 0, alt: 40 },
  speedMps: 3,
  headingDeg: 0,
  battery,
  gpsErrorM: 1,
  motorHealth: 1,
  gimbal: { pitchDeg: 90, yawOffsetDeg: 0 },
  intent: [],
})

const det = (id: string, over: Partial<Detection> = {}): Detection => ({
  id,
  label: 'anything',
  sensor: 'eo',
  severity: 'warning',
  confidence: 0.8,
  observers: [{ droneId: 'UAV-01', confidence: 0.8, bbox: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } }],
  corroboration: 'single',
  confirmedBy: ['UAV-01'],
  status: 'tracking',
  firstSeenS: 0,
  lastSeenS: 0,
  ...over,
})

const alert = (droneId: string, severity: Alert['severity'] = 'warning'): Alert => ({
  id: `${droneId}:low_battery`,
  droneId,
  kind: 'low_battery',
  severity,
  message: 'Battery 20%',
  action: null,
})

const snap = (timeS: number, over: Partial<SnapshotMessage> = {}): SnapshotMessage => ({
  type: 'snapshot',
  timeS,
  healthScore: 100,
  formation: 'v',
  constraints: { minSeparationM: 8, maxSpeedMps: 8, avoidance: 0.5 },
  target: { lat: 0, lon: 0, alt: 40 },
  base: { lat: 0, lon: 0, alt: 0 },
  drones: [drone('UAV-01')],
  links: [],
  alerts: [],
  detections: [],
  ...over,
})

describe('detections', () => {
  it('summarizes live, swarm, single, lost and critical', () => {
    const s = summarizeDetections([
      det('a'),
      det('b', { corroboration: 'swarm', severity: 'critical' }),
      det('c', { status: 'lost' }),
    ])
    expect(s).toEqual({ live: 2, swarm: 1, single: 1, lost: 1, critical: 1 })
  })

  it('indexes hits by observing drone', () => {
    const hits = hitsByDrone([
      det('a', {
        observers: [
          { droneId: 'UAV-01', confidence: 0.5 },
          { droneId: 'UAV-02', confidence: 0.6 },
        ],
      }),
      det('b'),
    ])
    expect(hits.get('UAV-01')?.map((h) => h.detection.id)).toEqual(['a', 'b'])
    expect(hits.get('UAV-02')).toHaveLength(1)
  })

  it('ranks feeds: critical sightings, then warnings, then alerted drones, then the rest; reserves hidden', () => {
    const feeds = rankFeeds(
      [drone('UAV-01'), drone('UAV-02'), drone('UAV-03'), drone('UAV-04'), drone('UAV-05', 'reserve')],
      [
        det('w', { observers: [{ droneId: 'UAV-03', confidence: 0.7 }] }),
        det('c', { severity: 'critical', observers: [{ droneId: 'UAV-04', confidence: 0.6 }] }),
      ],
      [alert('UAV-02')],
    )
    expect(feeds.map((f) => f.drone.id)).toEqual(['UAV-04', 'UAV-03', 'UAV-02', 'UAV-01'])
    expect(feeds[0]?.worst).toBe('critical')
    expect(feeds[3]?.worst).toBeNull()
  })

  it('keeps showing a real drone after it lands', () => {
    const landed = { ...drone('UAV-01', 'reserve'), link: {} as NonNullable<ReturnType<typeof drone>['link']> }
    expect(rankFeeds([landed, drone('UAV-02', 'reserve')], [], []).map((f) => f.drone.id)).toEqual(['UAV-01'])
  })

  it('formats values', () => {
    expect(formatConfidence(0.876)).toBe('88%')
    expect([5.4, 75, -1].map(formatAge)).toEqual(['5s', '1m 15s', '0s'])
    expect(formatAttribute(3.14159)).toBe('3.14')
    expect(formatAttribute('2.4 GHz')).toBe('2.4 GHz')
    expect(corroborationText(det('a'))).toBe('Single source · UAV-01')
    expect(corroborationText(det('a', { confirmedBy: [] }))).toBe('Single source · unknown')
    expect(corroborationText(det('a', { corroboration: 'swarm', confirmedBy: ['UAV-01', 'UAV-02'] }))).toBe(
      'Swarm-verified · 2 drones',
    )
  })

  it('converts to local metres', () => {
    const p = toLocalMeters({ lat: 0, lon: 0, alt: 0 }, { lat: 0.001, lon: 0.001 })
    expect(p.x).toBeCloseTo(111.3, 0)
    expect(p.y).toBeCloseTo(111.3, 0)
  })
})

describe('appendHistory', () => {
  it('appends per drone, bounded, ignoring duplicate frames', () => {
    let h = appendHistory(new Map(), snap(0))
    h = appendHistory(h, snap(0.1))
    h = appendHistory(h, snap(0.1))
    h = appendHistory(h, snap(0.2), 2)
    expect(h.get('UAV-01')?.map((s) => s.t)).toEqual([0.1, 0.2])
  })

  it('resets when the clock goes backwards and forgets departed drones', () => {
    const h = appendHistory(appendHistory(new Map(), snap(10)), snap(1, { drones: [drone('UAV-01'), drone('UAV-02')] }))
    expect(h.get('UAV-01')?.map((s) => s.t)).toEqual([1])
    expect(appendHistory(h, snap(2, { drones: [] })).size).toBe(0)
  })
})

describe('diffEvents', () => {
  it('emits nothing on first frame or a restart', () => {
    expect(diffEvents(null, snap(1))).toEqual([])
    expect(diffEvents(snap(5), snap(1, { detections: [det('a')] }))).toEqual([])
  })

  it('reports detection lifecycle', () => {
    const a = det('a')
    const swarm = det('a', { corroboration: 'swarm', confirmedBy: ['UAV-01', 'UAV-02'] })
    const lost = { ...swarm, status: 'lost' as const }
    const back = { ...swarm, status: 'tracking' as const }
    expect(diffEvents(snap(1), snap(2, { detections: [a] })).map((e) => e.kind)).toEqual(['detected'])
    expect(diffEvents(snap(2, { detections: [a] }), snap(3, { detections: [swarm] })).map((e) => e.kind)).toEqual([
      'confirmed',
    ])
    expect(diffEvents(snap(3, { detections: [swarm] }), snap(4, { detections: [lost] })).map((e) => e.kind)).toEqual([
      'lost',
    ])
    const re = diffEvents(snap(4, { detections: [lost] }), snap(5, { detections: [back] }))
    expect(re.map((e) => e.kind)).toEqual(['reacquired'])
    expect(re[0]?.ref).toEqual({ type: 'detection', id: 'a' })
  })

  it('reports a live anomaly that disappears as resolved, but not a lost track being dropped', () => {
    const live = det('anom-1', { confirmedBy: ['UAV-03'] })
    const r = diffEvents(snap(1, { detections: [live] }), snap(2))
    expect(r.map((e) => [e.kind, e.text])).toEqual([['resolved', 'anything on UAV-03 resolved']])
    expect(diffEvents(snap(1, { detections: [{ ...live, status: 'lost' }] }), snap(2))).toEqual([])
  })

  it('raises a face-match event once per subject, including on first sight', () => {
    const match = {
      status: 'match' as const,
      subjectId: 'WL-1234',
      list: 'Trespass notice',
      similarity: 0.9,
      droneId: 'UAV-02',
      seenS: 2,
    }
    const plain = det('p', { label: 'person' })
    const matched = det('p', { label: 'person', severity: 'critical', face: match })
    const first = diffEvents(snap(1), snap(2, { detections: [matched] }))
    expect(first.map((e) => e.kind)).toEqual(['detected', 'face_match'])
    const later = diffEvents(snap(2, { detections: [plain] }), snap(3, { detections: [matched] }))
    expect(later.map((e) => [e.kind, e.tone])).toEqual([['face_match', 'critical']])
    expect(later[0]?.text).toBe('person: Watchlist match WL-1234 (Trespass notice), 90% similar, seen by UAV-02')
    expect(diffEvents(snap(3, { detections: [matched] }), snap(4, { detections: [matched] }))).toEqual([])
  })

  it('reports alerts raised, escalated and cleared', () => {
    const w = alert('UAV-01')
    const c = alert('UAV-01', 'critical')
    expect(diffEvents(snap(1), snap(2, { alerts: [w] })).map((e) => e.kind)).toEqual(['alert'])
    expect(diffEvents(snap(2, { alerts: [w] }), snap(3, { alerts: [c] })).map((e) => e.kind)).toEqual(['escalated'])
    expect(diffEvents(snap(3, { alerts: [c] }), snap(4, { alerts: [c] }))).toEqual([])
    const cleared = diffEvents(snap(3, { alerts: [c] }), snap(4))
    expect(cleared[0]?.text).toBe('UAV-01: low battery cleared')
  })
})

describe('face text', () => {
  const base = { similarity: 0.42, droneId: 'UAV-01', seenS: 1 }
  it('describes matches and checked no-matches', () => {
    expect(faceTag({ ...base, status: 'match', subjectId: 'WL-1000' })).toBe('WL-1000 42%')
    expect(faceTag({ ...base, status: 'no_match' })).toBe('no match')
    expect(faceText({ ...base, status: 'no_match' })).toBe('Face checked by UAV-01: no watchlist match (score 42%)')
    expect(faceText({ ...base, status: 'match' })).toBe('Watchlist match, 42% similar, seen by UAV-01')
    expect(faceText({ ...base, status: 'match', review: 'pending' })).toBe('Possible watchlist match, 42% similar, seen by UAV-01')
    expect(faceTag({ ...base, status: 'match', subjectId: 'WL-1', review: 'pending' })).toBe('WL-1 42% ?')
    expect(faceTag({ ...base, status: 'match', subjectId: 'WL-1', review: 'rejected' })).toBe('not WL-1 42%')
  })
})

describe('appendEvents', () => {
  it('keeps newest first and bounds the log', () => {
    const e = (key: string) => ({
      key,
      t: 0,
      kind: 'alert' as const,
      tone: 'info' as const,
      text: key,
      ref: { type: 'drone' as const, id: 'UAV-01' },
    })
    const log = appendEvents(appendEvents([], [e('1'), e('2')]), [e('3')], 2)
    expect(log.map((x) => x.key)).toEqual(['3#3', '2#2'])
    expect(appendEvents(log, [])).toBe(log)
  })

  it('keeps keys unique when identical events are replayed', () => {
    const e = {
      key: 'same',
      t: 1,
      kind: 'alert' as const,
      tone: 'info' as const,
      text: 'x',
      ref: { type: 'drone' as const, id: 'UAV-01' },
    }
    const log = appendEvents(appendEvents([], [e]), [e])
    expect(new Set(log.map((x) => x.key)).size).toBe(2)
  })
})

describe('sparkline', () => {
  it('scales to a fixed domain and clamps outliers', () => {
    const g = sparkline([0, 50, 200], 100, 20, [0, 100], 0)
    expect(g.path).toBe('M0.0,20.0 L50.0,10.0 L100.0,0.0')
    expect(g.last).toEqual({ x: 100, y: 0 })
  })

  it('handles empty, single and flat domains', () => {
    expect(sparkline([], 10, 10, [0, 1])).toEqual({ path: '', last: null })
    expect(sparkline([5], 10, 10, [5, 5], 0).path).toBe('M0.0,10.0')
  })
})
