import type { Sighting } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { drone as makeDrone } from './testDrone'
import { resolveSource } from './cameraSource'
import { assessmentText, mergeSighting } from './sightings'

const sighting = (id: string, over: Partial<Sighting> = {}): Sighting => ({
  id, siteId: 's1', droneId: 'UAV-01', subjectId: 'WL-1', list: 'Trespass notice', similarity: 0.6, samples: 3, status: 'pending',
  firstSeenAt: 1, lastSeenAt: 1, position: null, assessment: null, reviewedBy: null, ...over,
})

describe('sightings', () => {
  it('puts undecided ones first, then the latest, and replaces updates in place', () => {
    const list = [sighting('a', { lastSeenAt: 5, status: 'confirmed' }), sighting('b', { lastSeenAt: 9, status: 'rejected' })]
    const added = mergeSighting(list, sighting('c'))
    expect(added.map((s) => s.id)).toEqual(['c', 'b', 'a'])
    expect(mergeSighting(added, sighting('c', { status: 'rejected' })).map((s) => s.id)).toEqual(['b', 'a', 'c'])
  })
  it('puts the assessment into words', () => {
    const a = { usable: false, realPerson: false, issues: ['blur'], scene: 'Red jacket.', model: 'm' }
    expect(assessmentText(sighting('a'))).toBeNull()
    expect(assessmentText(sighting('a', { assessment: a }))).toBe('Picture: may not be a real person, too poor to compare, blur. Red jacket.')
    expect(assessmentText(sighting('a', { assessment: { ...a, usable: true, realPerson: true, issues: [], scene: '' } }))).toBe('Picture is clear.')
  })
})

describe('video for a real drone', () => {
  const real = (live: boolean) => makeDrone({ link: { online: true, lastSeenAt: 1 }, camera: { live } })
  it('is the live camera or nothing, never a drawn picture', () => {
    expect(resolveSource(real(true), undefined)).toEqual({ kind: 'server' })
    expect(resolveSource(real(false), undefined)).toEqual({ kind: 'none' })
    expect(resolveSource(real(false), { kind: 'preview' })).toEqual({ kind: 'none' })
    expect(resolveSource(makeDrone({}), { kind: 'preview' })).toEqual({ kind: 'synthetic' })
  })
})
