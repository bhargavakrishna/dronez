import type { Command, GeoPosition, SwarmConstraints } from '@dronez/contract'
import type { Query } from '../db/db'
import { DEFAULT_CONSTRAINTS, type Steering } from './state'

interface SteeringRow {
  readonly live_constraints: SwarmConstraints | null
  readonly live_target: GeoPosition | null
}

const toSteering = (r: SteeringRow | undefined): Steering => ({
  constraints: r?.live_constraints ?? DEFAULT_CONSTRAINTS,
  target: r?.live_target ?? null,
})

export const readSteering = async (q: Query, siteId: string): Promise<Steering> =>
  toSteering((await q<SteeringRow>('SELECT live_constraints, live_target FROM sites WHERE id = $1', [siteId]))[0])

/** Stores what a confirmed command changed. null = nothing a later viewer needs to know. */
export async function saveSteering(q: Query, siteId: string, command: Command): Promise<Steering | null> {
  const change: readonly [string, unknown] | null =
    command.type === 'set_constraints'
      ? ['live_constraints', command.constraints]
      : command.type === 'move_to'
        ? ['live_target', command.position]
        : command.type === 'return_to_base'
          ? ['live_target', null]
          : null
  if (!change) return null
  const [column, value] = change
  const [row] = await q<SteeringRow>(
    `UPDATE sites SET ${column} = $2::jsonb WHERE id = $1 RETURNING live_constraints, live_target`,
    [siteId, value === null ? null : JSON.stringify(value)],
  )
  return toSteering(row)
}
