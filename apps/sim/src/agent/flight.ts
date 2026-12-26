import type { Command, DeviceMessage } from '@dronez/contract'
import { MISSIONS } from '../sites/missions'
import { sitePerception, siteSimConfig } from '../sites/registry'
import { createEngine, type SwarmEngine } from '../swarm/engine'
import { droneHeadingRad, gimbalOf } from '../swarm/swarm'
import { encodeJpeg } from '../video/jpeg'
import { renderFrame } from '../video/render'

const FRAME = { width: 640, height: 480, quality: 75 } as const
/** Horizontal field of view of the simulated camera, in degrees. */
const HFOV_DEG = 84

export interface Flight {
  step(dt: number): void
  /** The drone's own yes or no: null when it will comply. */
  execute(command: Command): string | null
  telemetry(): DeviceMessage
  detections(): DeviceMessage
  render(): Buffer
}

/** One simulated aircraft, flown by the same engine as the swarm simulator. */
export function createFlight(home: { readonly lat: number; readonly lon: number }, seed: number): Flight {
  const mission = { ...MISSIONS['perimeter-patrol']!, activeDrones: 1, reserveDrones: 0, cruiseAltM: 40, formation: 'v' as const }
  const site = { id: 'agent', name: 'Agent', description: '', location: home, mission }
  const template = { commRangeM: 250, intentHorizonS: 6 }
  const launch = (): SwarmEngine => createEngine(siteSimConfig(site, template), seed, sitePerception(site, template))
  let engine = launch()
  const drone = () => engine.snapshot().drones[0]!

  return {
    step: (dt) => engine.step(dt),
    execute(command) {
      const { role } = drone()
      if (command.type === 'return_to_base' && role !== 'active') return null
      if (command.type === 'move_to' && role === 'returning') return 'returning to base; wait until it has landed'
      // On the pad with a fresh battery: a new target means take off again.
      if (command.type === 'move_to' && role === 'reserve') engine = launch()
      return engine.dispatch(command)
    },
    telemetry() {
      const { position, speedMps, headingDeg, battery, gpsErrorM, motorHealth, role, intent, gimbal } = drone()
      return {
        type: 'telemetry', position, speedMps, headingDeg, battery, gpsErrorM, motorHealth, role, gimbal,
        intent: intent.slice(0, 20), hfovDeg: HFOV_DEG,
      }
    },
    detections() {
      const { timeS, detections } = engine.snapshot()
      const seen = detections.filter((d) => d.observers.length > 0 || d.status === 'lost').slice(0, 100)
      return { type: 'detections', timeS, detections: seen }
    },
    render() {
      const { swarm, objects, scene } = engine.world()
      const d = swarm.drones[0]!
      const rgb = renderFrame(
        {
          position: d.position, headingRad: droneHeadingRad(d, swarm), gimbal: gimbalOf(swarm, d.id),
          objects, scene, mode: 'eo', timeS: swarm.timeS,
        },
        FRAME.width, FRAME.height,
      )
      return encodeJpeg(rgb, FRAME.width, FRAME.height, FRAME.quality)
    },
  }
}
