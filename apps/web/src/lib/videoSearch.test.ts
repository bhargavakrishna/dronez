import type { FoundFace } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { photoProblem, toBase64 } from './photo'
import { addSample, answeredUntil, appearances, facesAt, formatVideoTime, nextDelay, recheckTimes, sampleSpeed, sampleStep, trimSamples, verdictOf, type VideoSample } from './videoSearch'

const face = (similarity: number, match: boolean): FoundFace => ({ bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, similarity, match, subjectId: match ? 'A' : null })
const at = (timeS: number, ...faces: FoundFace[]): VideoSample => ({ timeS, faces })

describe('sampling', () => {
  it('looks often at short videos and never too often at long ones', () => {
    expect(sampleStep(20)).toBe(0.4)
    expect(sampleSpeed(20)).toBe(1)
    expect(sampleSpeed(3600)).toBe(8)
    expect(sampleStep(3600)).toBe(6)
  })
  it('keeps answers in order and shows only what is fully answered', () => {
    const samples = addSample(addSample([at(0)], at(2)), at(1))
    expect(samples.map((s) => s.timeS)).toEqual([0, 1, 2])
    expect(answeredUntil([at(0), at(2)], [1])).toBe(0)
    expect(answeredUntil(samples, [])).toBe(2)
    expect(answeredUntil([], [0])).toBe(0)
  })
})

describe('appearances', () => {
  const hit = (t: number, s = 0.6) => at(t, face(0.1, false), face(s, true))
  it('joins nearby matches, keeps the best moment and splits distant ones', () => {
    const samples = [hit(0), hit(1, 0.8), at(2, face(0.2, false)), hit(3), hit(20)]
    const found = appearances(samples, 1, 'A')
    expect(found).toEqual([
      { fromS: 0, toS: 3, bestS: 1, similarity: 0.8, samples: 3 },
      { fromS: 20, toS: 20, bestS: 20, similarity: 0.6, samples: 1 },
    ])
    expect(verdictOf(samples, found)).toBe('found')
    expect(appearances(samples, 1, 'B')).toEqual([])
  })
  it('looks again around brief matches only, where it has not looked yet', () => {
    const times = recheckTimes([at(4), hit(5), at(6)], 0.4, 6.3, ['A'])
    expect(times.map((t) => t.toFixed(1))).toEqual(['3.4', '4.6', '5.4'])
    expect(recheckTimes([hit(1), hit(1.4), hit(1.8)], 0.4, 9, ['A'])).toEqual([])
  })
  it('does not call a single look a find', () => {
    const verdict = (s: VideoSample[]) => verdictOf(s, appearances(s, 1, 'A'))
    expect(verdict([hit(0), hit(1)])).toBe('unsure')
    expect(verdict([at(0, face(0.2, false))])).toBe('not_found')
    expect(verdict([at(0)])).toBe('no_faces')
  })
})

describe('drawing', () => {
  const box = (x: number, similarity: number, match = false): FoundFace => ({ bbox: { x, y: 0.5, w: 0.1, h: 0.1 }, similarity, match, subjectId: match ? 'A' : null })
  it('glides boxes between pictures and keeps the name on the same face', () => {
    const [face] = facesAt([at(0, box(0.2, 0.55, true)), at(1, box(0.4, 0.6, true))], 0.5, 0.4)
    expect(face?.bbox.x).toBeCloseTo(0.3)
    expect(face).toMatchObject({ similarity: 0.6, match: true })
  })
  it('never hands a name to someone else after a scene change', () => {
    const samples = [at(0, box(0.2, 0.7, true)), at(1, box(0.2, 0.05))]
    expect(facesAt(samples, 0.1, 0.4)).toEqual([box(0.2, 0.7, true)])
    expect(facesAt(samples, 0.9, 0.4)).toEqual([])
    expect(facesAt(samples, 1, 0.4)).toEqual([box(0.2, 0.05)])
  })
  it('gives two faces their own boxes and drops boxes that are too old', () => {
    expect(facesAt([at(0, box(0.2, 0.1), box(0.3, 0.1)), at(1, box(0.21, 0.1), box(0.31, 0.1))], 0, 0.4)).toHaveLength(2)
    expect(facesAt([at(1, box(0.2, 0.1))], 0.8, 0.4)).toHaveLength(1)
    expect(facesAt([at(1, box(0.2, 0.1))], 3, 0.4)).toEqual([])
    expect(facesAt([], 3, 0.4)).toEqual([])
  })
  it('gives a name only to the face that had it, and only for a moment', () => {
    const stranger = box(0.2, 0.3)
    const wantedOne = box(0.35, 0.5, true)
    expect(facesAt([at(0, stranger), at(0.4, wantedOne)], 0.1, 0.4)).toEqual([stranger])
    expect(facesAt([at(0, box(0.2, 0.6, true)), at(6, box(0.2, 0.6, true))], 3, 6)).toEqual([])
  })
  it('keeps every sighting of a long live search', () => {
    const many = [at(0, face(0.8, true)), ...Array.from({ length: 20 }, (_, i) => at(i + 1, face(0.1, false)))]
    const kept = trimSamples(many, 10)
    expect(kept.map((s) => s.timeS)).toEqual([0, 16, 17, 18, 19, 20])
    expect(trimSamples(kept, 10)).toBe(kept)
  })
  it('does not turn one wanted person into another', () => {
    const b = { ...box(0.2, 0.6, true), subjectId: 'B' }
    expect(facesAt([at(0, box(0.2, 0.6, true)), at(1, b)], 0.9, 0.4)).toEqual([])
  })
  it('shows a stream only as late as it must', () => {
    expect(nextDelay(0, 1, 0.02)).toBeCloseTo(1.1)
    expect(nextDelay(2, 1, 1)).toBeCloseTo(1.9)
    expect(nextDelay(0, 60, 1)).toBe(4.5)
  })
  it('writes times without rounding to 60 seconds', () => {
    expect([0, 9.44, 59.96, 75.5].map(formatVideoTime)).toEqual(['0:00.0', '0:09.4', '1:00.0', '1:15.5'])
  })
})

describe('photo', () => {
  it('checks the choice and encodes any size', async () => {
    expect(photoProblem(null)).toBe('Choose a photo')
    expect(photoProblem(new File([], 'a.jpg'))).toBe('Choose a photo')
    expect(photoProblem(new File([new Uint8Array(6 * 1024 * 1024)], 'a.jpg'))).toMatch('5 MB')
    expect(photoProblem(new File(['x'], 'a.jpg'))).toBeNull()
    const bytes = Buffer.alloc(100_000, 'dronez')
    expect(await toBase64(new Blob([bytes]))).toBe(bytes.toString('base64'))
  })
})
