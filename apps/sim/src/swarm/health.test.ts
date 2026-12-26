import { describe, expect, it } from 'vitest'
import { droneAlerts, healthScore, sortAlerts } from './health'

const nominal = { id: 'UAV-01', battery: 90, gpsErrorM: 1, motorHealth: 1 }
const ctx = { connected: new Set(['UAV-01']), reserveAvailable: true }

describe('droneAlerts', () => {
  it('returns nothing for a nominal, connected drone', () => {
    expect(droneAlerts(nominal, ctx)).toEqual([])
  })

  it('offers a reserve swap for low battery when a reserve exists', () => {
    const [alert] = droneAlerts({ ...nominal, battery: 10 }, ctx)
    expect(alert?.severity).toBe('critical')
    expect(alert?.action?.command).toEqual({ type: 'swap_with_reserve', droneId: 'UAV-01' })
  })

  it('falls back to RTB when no reserve is available', () => {
    const [alert] = droneAlerts({ ...nominal, motorHealth: 0.5 }, { ...ctx, reserveAvailable: false })
    expect(alert?.severity).toBe('warning')
    expect(alert?.action?.command.type).toBe('return_to_base')
  })

  it('only attaches an action to critical GPS drift', () => {
    expect(droneAlerts({ ...nominal, gpsErrorM: 7 }, ctx)[0]?.action).toBeNull()
    expect(droneAlerts({ ...nominal, gpsErrorM: 12 }, ctx)[0]?.action?.command.type).toBe('return_to_base')
  })

  it('flags isolated drones', () => {
    const alerts = droneAlerts(nominal, { ...ctx, connected: new Set() })
    expect(alerts.map((a) => a.kind)).toEqual(['link_loss'])
  })

  it('uses stable ids so the UI can key on them', () => {
    expect(droneAlerts({ ...nominal, battery: 20 }, ctx)[0]?.id).toBe('UAV-01:low_battery')
  })
})

describe('sortAlerts', () => {
  it('puts critical alerts first without mutating the input', () => {
    const warning = droneAlerts({ ...nominal, id: 'UAV-01', battery: 25 }, ctx)
    const critical = droneAlerts({ ...nominal, id: 'UAV-02', battery: 5 }, { ...ctx, connected: new Set(['UAV-02']) })
    const input = [...warning, ...critical]
    const sorted = sortAlerts(input)
    expect(sorted[0]?.severity).toBe('critical')
    expect(input[0]?.severity).toBe('warning')
  })
})

describe('healthScore', () => {
  it('is 100 with no alerts and 0 with no active drones', () => {
    expect(healthScore(10, [])).toBe(100)
    expect(healthScore(0, [])).toBe(0)
  })

  it('drops with alert severity and never goes negative', () => {
    const crit = droneAlerts({ ...nominal, battery: 1, motorHealth: 0.1, gpsErrorM: 20 }, ctx)
    expect(healthScore(1, crit)).toBe(0)
    const warn = droneAlerts({ ...nominal, battery: 25 }, ctx)
    expect(healthScore(2, warn)).toBe(83)
  })
})
