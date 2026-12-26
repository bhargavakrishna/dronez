import type { GeoPosition } from '@dronez/contract'
import { vec3, type Vec3 } from './vector'

const EARTH_RADIUS_M = 6_378_137
const DEG = Math.PI / 180

/** Keeps longitudes in [-180, 180) when an operating area straddles the antimeridian. */
export const wrapLongitude = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180

/**
 * Local tangent-plane conversion. Accurate to well under a metre within a few km of the
 * origin, which covers a swarm operating area. Swap for a full ECEF transform for larger theatres.
 */
export function enuToGeo(origin: GeoPosition, p: Vec3): GeoPosition {
  return {
    lat: origin.lat + p.y / EARTH_RADIUS_M / DEG,
    lon: wrapLongitude(origin.lon + p.x / (EARTH_RADIUS_M * Math.cos(origin.lat * DEG)) / DEG),
    alt: origin.alt + p.z,
  }
}

export function geoToEnu(origin: GeoPosition, g: GeoPosition): Vec3 {
  return vec3(
    wrapLongitude(g.lon - origin.lon) * DEG * EARTH_RADIUS_M * Math.cos(origin.lat * DEG),
    (g.lat - origin.lat) * DEG * EARTH_RADIUS_M,
    g.alt - origin.alt,
  )
}
