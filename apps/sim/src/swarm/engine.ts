import type { Command, SnapshotMessage } from '@dronez/contract'
import { createRng } from '../math/rng'
import { applyCommand } from './commands'
import { toSnapshot } from './snapshot'
import type { WorldObject } from '../perception/world'
import type { SceneKind } from '../video/scene'
import { createSwarm, stepSwarm, type SimConfig, type SwarmState } from './swarm'
import {
  createPerception,
  DEFAULT_PERCEPTION,
  stepPerception,
  toDetections,
  type PerceptionConfig,
  type PerceptionState,
} from '../perception/perception'

export interface SwarmEngine {
  step(dt: number): void
  /** Returns an operator-facing error, or null when the command was applied. */
  dispatch(command: Command): string | null
  snapshot(): SnapshotMessage
  state(): SwarmState
  /** Ground truth for rendering camera video (never sent to consoles directly). */
  world(): { readonly swarm: SwarmState; readonly objects: readonly WorldObject[]; readonly scene: SceneKind }
}

/**
 * The only stateful piece of the simulator: holds the current immutable SwarmState
 * and swaps it for a new one on every step or command.
 */
export function createEngine(
  config: SimConfig,
  seed: number,
  perceptionConfig: PerceptionConfig = DEFAULT_PERCEPTION,
): SwarmEngine {
  const rng = createRng(seed)
  // Separate stream so perception never perturbs the flight simulation's random sequence.
  const perceptionRng = createRng(seed ^ 0x9e3779b9)
  let current = createSwarm(config, rng)
  let perception: PerceptionState = createPerception(perceptionConfig, perceptionRng)

  return {
    step(dt) {
      current = stepSwarm(current, dt, rng)
      perception = stepPerception(perception, current, perceptionConfig, dt, perceptionRng)
    },
    dispatch(command) {
      const result = applyCommand(current, command, config)
      current = result.state
      return result.error
    },
    snapshot: () =>
      toSnapshot(current, config, toDetections(perception, current.timeS, config.origin, perceptionConfig.watchlist)),
    state: () => current,
    world: () => ({ swarm: current, objects: perception.objects, scene: perceptionConfig.scene ?? 'terrain' }),
  }
}
