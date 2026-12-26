import { describe, expect, it } from 'vitest'
import { MISSIONS } from './missions'
import { createSiteRegistry, sitePerception, siteSimConfig } from './registry'
import { DEFAULT_SITES, loadSitesFile, parseSites } from './sites'

const template = { commRangeM: 250, intentHorizonS: 6 }

describe('missions', () => {
  it('each mission brings its own anomaly types', () => {
    expect(MISSIONS['warehouse-security']!.ground.map((g) => g.label)).toContain('open dock door')
    expect(MISSIONS['perimeter-patrol']!.ground.map((g) => g.label)).toContain('fence breach')
    expect(MISSIONS['warehouse-security']!.cruiseAltM).toBeLessThan(MISSIONS['perimeter-patrol']!.cruiseAltM)
  })
})

describe('sites file', () => {
  it('loads the example with per-site overrides and custom catalogs', () => {
    const sites = loadSitesFile(new URL('../../sites.example.json', import.meta.url).pathname)
    expect(sites[0]?.mission.activeDrones).toBe(6)
    expect(sites[0]?.mission.cruiseAltM).toBe(15)
    expect(sites[1]?.mission.formation).toBe('grid')
    expect(sites[1]?.mission.ground[0]?.label).toBe('crop disease patch')
  })

  it('uses the mission watchlist, a custom one, or none', () => {
    const site = { id: 'a1', name: 'A', lat: 1, lon: 1, mission: 'warehouse-security' }
    const parse = (extra: object) => parseSites(JSON.stringify([{ ...site, ...extra }]), 's')[0]!.mission.watchlist
    expect(parse({})).toBe('Banned visitors')
    expect(parse({ watchlist: 'Night shift ban' })).toBe('Night shift ban')
    expect(parse({ watchlist: false })).toBeUndefined()
    expect(() => parse({ watchlist: '<b>x</b>' })).toThrow(/invalid/)
  })

  it('rejects unknown missions, duplicate ids, bad JSON and missing files', () => {
    const site = { id: 'a1', name: 'A', lat: 1, lon: 1, mission: 'warehouse-security' }
    expect(() => parseSites(JSON.stringify([{ ...site, mission: 'moon-base' }]), 's')).toThrow(/mission must be one of/)
    expect(() => parseSites(JSON.stringify([site, site]), 's')).toThrow(/unique/)
    expect(() => parseSites('[', 's')).toThrow(/not valid JSON/)
    expect(() => loadSitesFile('/nonexistent.json')).toThrow(/Cannot read sites file/)
  })
})

describe('site registry', () => {
  it('runs an independent swarm per site with its mission settings', () => {
    const registry = createSiteRegistry(DEFAULT_SITES, template, 3)
    registry.stepAll(0.05)
    const list = registry.list()
    expect(list).toHaveLength(DEFAULT_SITES.length)
    const wh = registry.get('hosur-wh7')!
    const snap = wh.engine.snapshot()
    expect(snap.formation).toBe('grid')
    expect(snap.base.lat).toBeCloseTo(12.7409)
    expect(list.find((s) => s.id === 'hosur-wh7')).toMatchObject({
      activeDrones: 8,
      mission: { label: 'Warehouse security' },
    })
    expect(registry.get('nope')).toBeUndefined()
  })

  it('derives flight and perception config from the mission, honouring overrides', () => {
    const def = DEFAULT_SITES[1]!
    expect(siteSimConfig(def, template)).toMatchObject({ cruiseAltM: 18, activeCount: 8, initialFormation: 'grid' })
    expect(sitePerception(def, template).spawnPerMin).toBe(def.mission.spawnPerMin)
    expect(sitePerception(def, { ...template, perception: { spawnPerMin: 0 } }).spawnPerMin).toBe(0)
    const stream = { kind: 'whep' as const, urlTemplate: 'http://gw/{id}/whep' }
    expect(siteSimConfig(def, { ...template, stream }).stream).toEqual(stream)
  })
})
