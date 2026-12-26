import type { GeoPosition } from '@dronez/contract'
import { distanceM, type LatLon } from './mapFollow'

export interface Measurement {
  /** Along the ground, from the spot right below the drone. */
  readonly groundM: number
  /** Straight line through the air, from the drone itself. */
  readonly directM: number
  /** Which way to go from the drone: 0 is north, 90 is east. */
  readonly bearingDeg: number
}

export function measureFrom(drone: GeoPosition, point: LatLon): Measurement {
  const groundM = distanceM(drone, point)
  const north = point.lat - drone.lat
  const east = (point.lon - drone.lon) * Math.cos((drone.lat * Math.PI) / 180)
  return {
    groundM,
    directM: Math.hypot(groundM, drone.alt),
    bearingDeg: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360,
  }
}

export const formatDistance = (m: number): string => (m < 999.5 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`)

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const

export const compassName = (bearingDeg: number): string => COMPASS[Math.round(bearingDeg / 45) % COMPASS.length] ?? 'north'
