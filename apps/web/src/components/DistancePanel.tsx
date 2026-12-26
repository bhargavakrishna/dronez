import type { DistanceTool } from '../hooks/useDistanceTool'
import { compassName, formatDistance, measureFrom } from '../lib/measure'

/** Switches the distance tool on and off, and says how far the clicked point is from the drone. */
export function DistancePanel({ tool }: { readonly tool: DistanceTool }) {
  const { active, drone, mark, toggle } = tool
  const m = drone && mark ? measureFrom(drone.position, mark.point) : null
  return (
    <div className="map-distance">
      <button type="button" className="btn-ghost" aria-pressed={active} onClick={toggle}>
        {active ? 'Stop measuring' : 'Measure distance'}
      </button>
      {active && (
        <div className="map-distance-result" role="status">
          {!drone && <p>No drone to measure from.</p>}
          {drone && !m && <p>Click the map to measure from {drone.id}.</p>}
          {drone && m && (
            <>
              <b>{formatDistance(m.groundM)}</b>
              <p>
                {compassName(m.bearingDeg)} of {drone.id}, along the ground
              </p>
              <p>{formatDistance(m.directM)} straight from the drone</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
