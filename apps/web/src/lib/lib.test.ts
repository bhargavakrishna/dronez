import type { Alert, DroneTelemetry } from '@dronez/contract'
import { describe, expect, it } from 'vitest'
import { parseServerMessage, reconnectDelayMs } from './protocol'
import { countRoles, droneTone, formatClock, healthBand, sameConstraints, worstSeverityByDrone } from './status'

const drone = (id: string, role: DroneTelemetry['role'] = 'active'): DroneTelemetry => ({
  id,
  role,
  position: { lat: 0, lon: 0, alt: 40 },
  speedMps: 0,
  headingDeg: 0,
  battery: 90,
  gpsErrorM: 1,
  motorHealth: 1,
  gimbal: { pitchDeg: 90, yawOffsetDeg: 0 },
  intent: [],
})

const alert = (droneId: string, severity: Alert['severity']): Alert => ({
  id: `${droneId}:${severity}`,
  droneId,
  kind: 'low_battery',
  severity,
  message: 'x',
  action: null,
})

describe('parseServerMessage', () => {
  it('returns valid messages', () => {
    expect(parseServerMessage('{"type":"error","message":"nope"}')).toEqual({ type: 'error', message: 'nope' })
  })

  it('drops malformed, invalid and non-string frames', () => {
    expect(parseServerMessage('{bad')).toBeNull()
    expect(parseServerMessage('{"type":"snapshot"}')).toBeNull()
    expect(parseServerMessage(new ArrayBuffer(4))).toBeNull()
  })
})

describe('reconnectDelayMs', () => {
  it('backs off exponentially with a cap', () => {
    expect([0, 1, 2, 10].map(reconnectDelayMs)).toEqual([500, 1000, 2000, 5000])
    expect(reconnectDelayMs(-3)).toBe(500)
  })
})

describe('worstSeverityByDrone / droneTone', () => {
  const worst = worstSeverityByDrone([
    alert('UAV-01', 'warning'),
    alert('UAV-01', 'critical'),
    alert('UAV-02', 'warning'),
  ])

  it('keeps the worst severity per drone', () => {
    expect(worst.get('UAV-01')).toBe('critical')
    expect(worst.get('UAV-02')).toBe('warning')
    expect(worstSeverityByDrone([alert('UAV-03', 'critical'), alert('UAV-03', 'warning')]).get('UAV-03')).toBe(
      'critical',
    )
  })

  it('derives tone from role first, then alerts', () => {
    expect(droneTone(drone('UAV-01'), worst)).toBe('critical')
    expect(droneTone(drone('UAV-09'), worst)).toBe('nominal')
    expect(droneTone(drone('UAV-01', 'reserve'), worst)).toBe('reserve')
    expect(droneTone(drone('UAV-01', 'returning'), worst)).toBe('returning')
  })
})

describe('healthBand', () => {
  it('bands the score', () => {
    expect([95, 80, 60, 10].map(healthBand)).toEqual(['good', 'good', 'degraded', 'poor'])
  })
})

describe('countRoles', () => {
  it('counts drones by role', () => {
    expect(countRoles([drone('UAV-01'), drone('UAV-02', 'reserve'), drone('UAV-03')])).toEqual({
      active: 2,
      reserve: 1,
      returning: 0,
    })
  })
})

describe('sameConstraints', () => {
  it('compares by value', () => {
    const c = { minSeparationM: 8, maxSpeedMps: 8, avoidance: 0.6 }
    expect(sameConstraints(c, { ...c })).toBe(true)
    expect(sameConstraints(c, { ...c, avoidance: 0.65 })).toBe(false)
  })
})

describe('formatClock', () => {
  it('formats mission time', () => {
    expect(formatClock(0)).toBe('T+00:00')
    expect(formatClock(125.9)).toBe('T+02:05')
    expect(formatClock(-4)).toBe('T+00:00')
    expect(formatClock(Date.UTC(2026, 11, 25, 9, 5, 7) / 1000)).toBe('09:05:07Z')
  })
})
