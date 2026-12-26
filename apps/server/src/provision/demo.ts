import type { Db } from '../db/db'
import { applyTenant, DEMO_PASSWORD_HASH, setDroneKey, type TenantFile } from './provision'

/** DEVELOPMENT ONLY. Public values, loaded only into the embedded database on this machine. Password: dronez-demo-66b459 */
export const DEMO_DEVICE_KEY = 'dz_demo_key_for_local_development_only'

const user = (username: string, displayName: string, role: 'viewer' | 'operator' | 'admin', commandCenter?: string) => ({
  username, displayName, role, passwordHash: DEMO_PASSWORD_HASH, ...(commandCenter ? { commandCenter } : {}),
})

export const DEMO_TENANTS: readonly TenantFile[] = [
  {
    id: 'demo',
    name: 'Demo Security',
    aiAssist: true,
    watchlists: [{ id: 'trespass', name: 'Trespass notice' }],
    sites: [
      {
        id: 'blr-perimeter', name: 'Hyderabad HITEC City', description: 'One live drone patrolling the campus.',
        mission: { kind: 'perimeter-patrol', label: 'Perimeter patrol' },
        lat: 17.4474, lon: 78.3762, faceRecognition: true, watchlists: ['trespass'], drones: ['UAV-01'],
      },
      {
        id: 'hosur-wh7', name: 'Hosur Warehouse 7', description: 'No drone connected yet.',
        mission: { kind: 'warehouse-security', label: 'Warehouse security' },
        lat: 12.7409, lon: 77.8253, drones: ['UAV-02'],
      },
    ],
    commandCenters: [
      { id: 'bengaluru', name: 'Hyderabad centre', sites: ['blr-perimeter', 'hosur-wh7'] },
      { id: 'hosur', name: 'Hosur centre', sites: ['hosur-wh7'] },
    ],
    users: [
      user('admin', 'Demo Admin', 'admin'),
      user('operator', 'Demo Operator', 'operator', 'bengaluru'),
      user('viewer', 'Demo Viewer', 'viewer', 'bengaluru'),
      user('hosur', 'Hosur Operator', 'operator', 'hosur'),
    ],
  },
  {
    id: 'acme',
    name: 'Acme Logistics',
    sites: [
      {
        id: 'acme-yard', name: 'Acme Yard', description: 'A second organisation, to show the separation.',
        mission: { kind: 'warehouse-security', label: 'Warehouse security' }, lat: 13.0827, lon: 80.2707,
      },
    ],
    users: [user('operator', 'Acme Operator', 'operator')],
  },
]

export async function seedDemo(db: Db): Promise<void> {
  for (const t of DEMO_TENANTS) await applyTenant(db, t)
  await setDroneKey(db, 'demo', 'UAV-01', DEMO_DEVICE_KEY)
}
