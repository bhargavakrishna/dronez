import type { Command } from '@dronez/contract'
import { geoToEnu } from '../math/geo'
import { VITALS, type SimDrone } from './drone'
import { compactSlots, type SimConfig, type SwarmState } from './swarm'

export interface CommandResult {
  readonly state: SwarmState
  /** Operator-facing reason when the command could not be applied. */
  readonly error: string | null
}

const ok = (state: SwarmState): CommandResult => ({ state, error: null })
const fail = (state: SwarmState, error: string): CommandResult => ({ state, error })

const findActive = (state: SwarmState, id: string): SimDrone | undefined =>
  state.drones.find((d) => d.id === id && d.role === 'active')

function swapWithReserve(state: SwarmState, droneId: string): CommandResult {
  const outgoing = findActive(state, droneId)
  if (!outgoing) return fail(state, `${droneId} is not an active unit`)
  const [incoming] = state.drones
    .filter((d) => d.role === 'reserve' && d.battery >= VITALS.swapReadyPct)
    .sort((a, b) => b.battery - a.battery)
  if (!incoming) return fail(state, 'No charged reserve available')

  const drones = state.drones.map((d): SimDrone => {
    if (d.id === outgoing.id) return { ...d, role: 'returning', slot: null }
    if (d.id === incoming.id) return { ...d, role: 'active', slot: outgoing.slot }
    return d
  })
  return ok({ ...state, drones })
}

function returnToBase(state: SwarmState, droneId: string): CommandResult {
  if (!findActive(state, droneId)) return fail(state, `${droneId} is not an active unit`)
  const drones = state.drones.map((d): SimDrone => (d.id === droneId ? { ...d, role: 'returning', slot: null } : d))
  return ok({ ...state, drones: compactSlots(drones) })
}

/** Below this horizontal move (m) the formation keeps its current facing. */
const MIN_REHEADING_DISTANCE_M = 5

function moveTo(state: SwarmState, command: Extract<Command, { type: 'move_to' }>, config: SimConfig): CommandResult {
  const target = geoToEnu(config.origin, command.position)
  if (Math.hypot(target.x, target.y) > config.geofenceRadiusM) {
    return fail(state, `Target is outside the ${(config.geofenceRadiusM / 1000).toFixed(1)} km operating area`)
  }
  const dx = target.x - state.target.x
  const dy = target.y - state.target.y
  const headingRad = Math.hypot(dx, dy) < MIN_REHEADING_DISTANCE_M ? state.headingRad : Math.atan2(dx, dy)
  return ok({ ...state, target, headingRad })
}

function setGimbal(state: SwarmState, command: Extract<Command, { type: 'set_gimbal' }>): CommandResult {
  if (command.droneId === undefined) {
    return ok({ ...state, gimbals: Object.fromEntries(state.drones.map((d) => [d.id, command.gimbal])) })
  }
  if (!state.drones.some((d) => d.id === command.droneId)) return fail(state, `Unknown drone ${command.droneId}`)
  return ok({ ...state, gimbals: { ...state.gimbals, [command.droneId]: command.gimbal } })
}

/** Applies a validated operator command. Pure: never mutates `state`. */
export function applyCommand(state: SwarmState, command: Command, config: SimConfig): CommandResult {
  switch (command.type) {
    case 'set_formation':
      return ok({ ...state, formation: command.formation })
    case 'set_constraints':
      return ok({ ...state, constraints: command.constraints })
    case 'move_to':
      return moveTo(state, command, config)
    case 'swap_with_reserve':
      return swapWithReserve(state, command.droneId)
    case 'return_to_base':
      return returnToBase(state, command.droneId)
    case 'set_gimbal':
      return setGimbal(state, command)
  }
}
