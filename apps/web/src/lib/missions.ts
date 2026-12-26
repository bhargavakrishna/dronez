import type { Site } from '@dronez/contract'

/** Presentation for known mission kinds; unknown kinds still render with a generic look. */
export const MISSION_STYLE: Record<string, { readonly icon: string; readonly hue: string }> = {
  'perimeter-patrol': { icon: '⛨', hue: '#4fc3f7' },
  'warehouse-security': { icon: '▦', hue: '#f5b041' },
  'solar-inspection': { icon: '☀', hue: '#ffd54f' },
  'search-rescue': { icon: '✚', hue: '#ef5350' },
  general: { icon: '◎', hue: '#b39ddb' },
}

export const missionStyle = (kind: string) => MISSION_STYLE[kind] ?? { icon: '◎', hue: '#8b98a8' }

/** Filter sites by mission kind ('all' = everything) and free text over name/description/mission. */
export function filterSites(sites: readonly Site[], kind: string, query: string): readonly Site[] {
  const q = query.trim().toLowerCase()
  return sites.filter(
    (s) =>
      (kind === 'all' || s.mission.kind === kind) &&
      (q === '' || `${s.name} ${s.description} ${s.mission.label}`.toLowerCase().includes(q)),
  )
}

/** Distinct missions present, in first-seen order, for the filter chips. */
export const missionsOf = (sites: readonly Site[]): readonly Site['mission'][] =>
  sites.reduce<Site['mission'][]>(
    (acc, s) => (acc.some((m) => m.kind === s.mission.kind) ? acc : [...acc, s.mission]),
    [],
  )
