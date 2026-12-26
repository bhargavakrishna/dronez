import type { Detection, DroneTelemetry, GeoPosition, SnapshotMessage } from '@dronez/contract'
import { enuToGeo } from '../math/geo'
import { length, type Vec3 } from '../math/vector'
import { VITALS, type SimDrone } from './drone'
import { droneAlerts, healthScore, sortAlerts } from './health'
import { computeLinks, connectedIds } from './links'
import { projectIntent } from './steering'
import { droneHeadingRad, gimbalOf, slotTargets, targetFor, type SimConfig, type SwarmState } from './swarm'

const INTENT_STEP_S = 1

const round = (v: number, digits: number): number => Number(v.toFixed(digits))

const toGeo = (config: SimConfig, p: Vec3): GeoPosition => {
  const g = enuToGeo(config.origin, p)
  return { lat: round(g.lat, 7), lon: round(g.lon, 7), alt: round(g.alt, 2) }
}

function telemetry(d: SimDrone, state: SwarmState, slots: readonly Vec3[], config: SimConfig): DroneTelemetry {
  const intent =
    d.role === 'reserve'
      ? []
      : projectIntent(
          { position: d.position, velocity: d.velocity, target: targetFor(d, slots), constraints: state.constraints },
          config.intentHorizonS,
          INTENT_STEP_S,
        ).map((p) => toGeo(config, p))
  return {
    id: d.id,
    role: d.role,
    position: toGeo(config, d.position),
    speedMps: round(length(d.velocity), 2),
    headingDeg: round(((((droneHeadingRad(d, state) * 180) / Math.PI) % 360) + 360) % 360, 1),
    battery: round(d.battery, 1),
    gpsErrorM: round(d.gpsErrorM, 2),
    motorHealth: round(d.motorHealth, 3),
    intent,
    gimbal: gimbalOf(state, d.id),
    ...(config.stream
      ? { stream: { kind: config.stream.kind, url: config.stream.urlTemplate.replace('{id}', d.id) } }
      : {}),
  }
}

/** Converts internal ENU state into the wire contract consumed by operator consoles. */
export function toSnapshot(
  state: SwarmState,
  config: SimConfig,
  detections: readonly Detection[] = [],
): SnapshotMessage {
  const slots = slotTargets(state)
  const airborne = state.drones.filter((d) => d.role !== 'reserve')
  const active = state.drones.filter((d) => d.role === 'active')
  const links = computeLinks(airborne, config.commRangeM)
  const context = {
    connected: connectedIds(links),
    reserveAvailable: state.drones.some((d) => d.role === 'reserve' && d.battery >= VITALS.swapReadyPct),
  }
  const alerts = sortAlerts(active.flatMap((d) => droneAlerts(d, context)))

  return {
    type: 'snapshot',
    timeS: round(state.timeS, 2),
    healthScore: healthScore(active.length, alerts),
    formation: state.formation,
    constraints: state.constraints,
    target: toGeo(config, state.target),
    base: config.origin,
    drones: state.drones.map((d) => telemetry(d, state, slots, config)),
    links: [...links],
    alerts: [...alerts],
    detections: [...detections],
  }
}
