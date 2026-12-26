import { describe, expect, it } from 'vitest'
import { commandSchema, serverMessageSchema } from './schemas'

describe('commandSchema', () => {
  it('accepts a valid formation change', () => {
    expect(commandSchema.safeParse({ type: 'set_formation', formation: 'ring' }).success).toBe(true)
  })

  it('rejects unknown formations', () => {
    expect(commandSchema.safeParse({ type: 'set_formation', formation: 'star' }).success).toBe(false)
  })

  it('rejects constraints outside operating limits', () => {
    const result = commandSchema.safeParse({
      type: 'set_constraints',
      constraints: { minSeparationM: 1, maxSpeedMps: 10, avoidance: 0.5 },
    })
    expect(result.success).toBe(false)
  })

  it('rejects move_to altitudes outside the allowed band', () => {
    const base = { type: 'move_to', position: { lat: 12.9, lon: 77.5 } }
    expect(commandSchema.safeParse({ ...base, position: { ...base.position, alt: 5 } }).success).toBe(false)
    expect(commandSchema.safeParse({ ...base, position: { ...base.position, alt: 60 } }).success).toBe(true)
  })

  it('rejects malformed drone ids', () => {
    expect(commandSchema.safeParse({ type: 'return_to_base', droneId: '<script>' }).success).toBe(false)
    expect(commandSchema.safeParse({ type: 'return_to_base', droneId: 'UAV-07' }).success).toBe(true)
  })

  it('rejects unknown command types', () => {
    expect(commandSchema.safeParse({ type: 'self_destruct' }).success).toBe(false)
  })
})

describe('serverMessageSchema', () => {
  it('parses error messages', () => {
    const parsed = serverMessageSchema.parse({ type: 'error', message: 'rate limited' })
    expect(parsed.type).toBe('error')
  })
})

describe('gimbal', () => {
  it('accepts set_gimbal within limits, with or without a drone, and rejects out-of-range tilt', () => {
    expect(commandSchema.parse({ type: 'set_gimbal', gimbal: { pitchDeg: 30, yawOffsetDeg: 45 } }).type).toBe(
      'set_gimbal',
    )
    expect(
      commandSchema.safeParse({ type: 'set_gimbal', droneId: 'UAV-01', gimbal: { pitchDeg: 90, yawOffsetDeg: 0 } })
        .success,
    ).toBe(true)
    expect(commandSchema.safeParse({ type: 'set_gimbal', gimbal: { pitchDeg: 5, yawOffsetDeg: 0 } }).success).toBe(
      false,
    )
    expect(commandSchema.safeParse({ type: 'set_gimbal', gimbal: { pitchDeg: 45, yawOffsetDeg: 200 } }).success).toBe(
      false,
    )
  })
})
