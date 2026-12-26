import { describe, expect, it } from 'vitest'
import { loginRequestSchema, serverMessageSchema, siteSchema } from './index'

const site = {
  id: 'hosur-wh7',
  name: 'Hosur Warehouse 7',
  description: 'Night security',
  mission: { kind: 'warehouse-security', label: 'Warehouse security' },
  location: { lat: 12.74, lon: 77.82 },
  activeDrones: 8,
  reserveDrones: 2,
  liveDetections: 0,
  healthScore: 100,
}

describe('session contract', () => {
  it('normalises usernames and bounds passwords', () => {
    expect(loginRequestSchema.parse({ username: '  Alice ', password: 'x' }).username).toBe('alice')
    expect(loginRequestSchema.safeParse({ username: 'a', password: 'x'.repeat(300) }).success).toBe(false)
  })

  it('validates sites and the welcome frame', () => {
    expect(siteSchema.safeParse(site).success).toBe(true)
    expect(siteSchema.safeParse({ ...site, id: 'Bad Id!' }).success).toBe(false)
    const welcome = { type: 'welcome', site, operator: { username: 'alice', displayName: 'Alice', role: 'operator' } }
    expect(serverMessageSchema.safeParse(welcome).success).toBe(true)
  })
})
