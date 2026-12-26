export interface LatLon {
  readonly lat: number
  readonly lon: number
}

const M_PER_DEG = 111_195
/** Share of the view height the drone may drift from the middle before the map moves. */
const DRIFT = 0.2

/** Flat-earth distance: exact enough within one site. */
export function distanceM(a: LatLon, b: LatLon): number {
  const north = (b.lat - a.lat) * M_PER_DEG
  const east = (b.lon - a.lon) * M_PER_DEG * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(north, east)
}

/** A map that slides constantly is hard to read, so it moves only when the drone nears the edge. */
export const needsRecentre = (centre: LatLon | null, drone: LatLon, viewM: number): boolean =>
  centre === null || distanceM(centre, drone) > viewM * DRIFT
