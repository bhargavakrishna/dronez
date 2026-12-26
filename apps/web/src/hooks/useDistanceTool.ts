import type { DroneTelemetry } from '@dronez/contract'
import { useCallback, useMemo, useState } from 'react'
import type { LatLon } from '../lib/mapFollow'

export interface DistanceMark {
  readonly droneId: string
  readonly point: LatLon
}

export interface DistanceTool {
  readonly active: boolean
  /** The drone measured from: the selected one, else the one in the main picture, else the first. */
  readonly drone: DroneTelemetry | null
  readonly mark: DistanceMark | null
  readonly toggle: () => void
  /** Takes a click on the map; false when not measuring, so that the click keeps its usual meaning. */
  readonly pick: (point: LatLon) => boolean
}

export function useDistanceTool(drones: readonly DroneTelemetry[], preferredIds: readonly (string | null)[]): DistanceTool {
  const [active, setActive] = useState(false)
  const [point, setPoint] = useState<LatLon | null>(null)
  const preferred = preferredIds.find((id) => drones.some((d) => d.id === id))
  const drone = drones.find((d) => d.id === preferred) ?? drones[0] ?? null
  const droneId = drone?.id
  const mark = useMemo(() => (active && point && droneId ? { droneId, point } : null), [active, point, droneId])

  const toggle = useCallback(() => {
    setActive((a) => !a)
    setPoint(null)
  }, [])
  const pick = useCallback(
    (p: LatLon) => {
      if (active) setPoint(p)
      return active
    },
    [active],
  )
  return { active, drone, mark, toggle, pick }
}
