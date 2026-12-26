import { describe, expect, it } from 'vitest'
import { vec3 } from '../math/vector'
import { createCamera, NADIR } from '../perception/camera'
import { boxFor } from '../perception/sensor'
import type { WorldObject } from '../perception/world'
import { encodeJpeg } from './jpeg'
import { renderFrame } from './render'
import { createProps, groundAt, SCENE_KINDS } from './scene'
import { coverage, shapeFor } from './shapes'
import { createTicketStore } from './tickets'

const marker = (bytes: Buffer, code: number): number => bytes.findIndex((b, i) => b === 0xff && bytes[i + 1] === code)

describe('encodeJpeg', () => {
  it('writes a well-formed baseline JPEG with the right dimensions', () => {
    const w = 37
    const h = 21
    const rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 13) % 256)
    const jpg = encodeJpeg(rgb, w, h, 80)
    expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8])
    expect([jpg[jpg.length - 2], jpg[jpg.length - 1]]).toEqual([0xff, 0xd9])
    const sof = marker(jpg, 0xc0)
    expect(jpg.readUInt16BE(sof + 5)).toBe(h)
    expect(jpg.readUInt16BE(sof + 7)).toBe(w)
    expect(marker(jpg, 0xc4)).toBeGreaterThan(0)
    expect(marker(jpg, 0xda)).toBeGreaterThan(sof)
  })

  it('stuffs 0xFF bytes in the entropy-coded data and compresses flat images well', () => {
    const flat = encodeJpeg(new Uint8Array(64 * 64 * 3).fill(200), 64, 64)
    const noisy = encodeJpeg(
      new Uint8Array(64 * 64 * 3).map((_, i) => (i * 7919) % 256),
      64,
      64,
    )
    expect(flat.length).toBeLessThan(noisy.length)
    const scan = noisy.subarray(marker(noisy, 0xda) + 14, noisy.length - 2)
    scan.forEach((b, i) => {
      if (b === 0xff) expect(scan[i + 1]).toBe(0x00)
    })
  })

  it('rejects mismatched buffers', () => {
    expect(() => encodeJpeg(new Uint8Array(5), 2, 2)).toThrow(/does not match/)
  })
})

const object = (label: string, x: number, y: number, sizeM = 4): WorldObject => ({
  id: `o-${label}`,
  profile: { label, sensor: 'eo', severity: 'warning', sizeM, speedMps: 0, visibility: 1 },
  position: vec3(x, y, 0),
  headingRad: 0,
  expiresAtS: null,
})

const pixel = (rgb: Uint8Array, w: number, x: number, y: number) => {
  const i = (Math.round(y) * w + Math.round(x)) * 3
  return [rgb[i]!, rgb[i + 1]!, rgb[i + 2]!] as const
}

describe('renderFrame', () => {
  const W = 160
  const H = 120
  const base = { headingRad: 0, gimbal: NADIR, props: [], mode: 'eo' as const, timeS: 0 }
  const centreOf = (b: { x: number; y: number; w: number; h: number }) =>
    [(b.x + b.w / 2) * W, (b.y + b.h / 2) * H] as const
  const brownish = ([r, g, b]: readonly number[]) => r! > b! + 30 && r! > g!

  it('draws an object inside the AI box for it (nadir)', () => {
    const drone = vec3(0, 0, 40)
    const pallet = object('fallen pallet', 12, 8, 6)
    const rgb = renderFrame({ ...base, position: drone, objects: [pallet] }, W, H)
    const box = boxFor(createCamera(drone, 0, NADIR), pallet)!.bbox
    const [cx, cy] = centreOf(box)
    expect(brownish(pixel(rgb, W, cx, cy))).toBe(true)
    const empty = renderFrame({ ...base, position: drone, objects: [] }, W, H)
    expect(brownish(pixel(empty, W, cx, cy))).toBe(false)
  })

  it('keeps boxes on objects when the gimbal is tilted and panned (oblique inspection)', () => {
    const drone = vec3(0, 0, 22)
    const gimbal = { pitchDeg: 30, yawOffsetDeg: 45 }
    const car = object('vehicle in fire lane', 30, 30, 4.5)
    const rgb = renderFrame({ ...base, position: drone, gimbal, objects: [car] }, W, H)
    const box = boxFor(createCamera(drone, 0, gimbal), car)!.bbox
    const [cx, cy] = centreOf(box)
    const empty = renderFrame({ ...base, position: drone, gimbal, objects: [] }, W, H)
    const diff = pixel(rgb, W, cx, cy).reduce((s, v, k) => s + Math.abs(v - pixel(empty, W, cx, cy)[k]!), 0)
    expect(diff).toBeGreaterThan(60)
  })

  it('shows sky above the horizon when looking nearly level', () => {
    const rgb = renderFrame(
      { ...base, position: vec3(0, 0, 20), gimbal: { pitchDeg: 10, yawOffsetDeg: 0 }, objects: [] },
      W,
      H,
    )
    const [r, g, b] = pixel(rgb, W, W / 2, 1)
    expect(b).toBeGreaterThan(r)
    expect(b).toBeGreaterThan(150)
    expect(g).toBeGreaterThan(100)
  })

  it('renders thermal as white-hot: people bright, ground dark', () => {
    const person = object('intruder', 0, 0, 2)
    const rgb = renderFrame({ ...base, position: vec3(0, 0, 40), objects: [person], mode: 'thermal' }, W, H)
    const around = [-2, -1, 0, 1, 2].flatMap((dx) =>
      [-2, -1, 0, 1, 2].map((dy) => pixel(rgb, W, W / 2 + dx, H / 2 + dy)[0]),
    )
    const [corner] = pixel(rgb, W, 2, 2)
    expect(Math.max(...around)).toBeGreaterThan(180)
    expect(corner).toBeLessThan(120)
  })

  it('renders every scene with its scenery, fast enough for live video', () => {
    for (const scene of SCENE_KINDS) {
      const t0 = performance.now()
      const rgb = renderFrame(
        {
          headingRad: 0,
          gimbal: { pitchDeg: 35, yawOffsetDeg: 0 },
          position: vec3(0, 100, 22),
          objects: [],
          scene,
          mode: 'eo',
          timeS: 0,
        },
        W,
        H,
      )
      expect(performance.now() - t0).toBeLessThan(1500)
      expect(rgb.some((v) => v > 0)).toBe(true)
      expect(createProps(scene).length).toBeGreaterThan(0)
    }
  })
})

describe('scenes', () => {
  it('paints parking bays and keeps parked cars inside the painted lot', () => {
    const out = new Float64Array(3)
    groundAt('parking', 0.02, 1, 0.05, out) // on a bay separator line
    expect(out[0]).toBeGreaterThan(180)
    groundAt('parking', 1.35, 2.6, 0.05, out) // middle of a bay
    expect(out[0]).toBeLessThan(110)
    const cars = createProps('parking').filter((p) => p.style === 'car')
    expect(cars.length).toBeGreaterThan(1000)
    cars.forEach((c) => {
      groundAt('parking', c.x, c.y, 0.05, out)
      expect(out[0]).toBeLessThan(140) // asphalt under every car, never grass
    })
  })

  it('anti-aliases thin paint at a distance instead of shimmering', () => {
    const near = new Float64Array(3)
    const far = new Float64Array(3)
    groundAt('parking', 0.02, 1, 0.05, near)
    groundAt('parking', 0.02, 1, 2, far)
    expect(far[0]).toBeLessThan(near[0]!)
  })
})

describe('shapes', () => {
  it('maps any free-form label to a plausible look, with a generic fallback', () => {
    expect(shapeFor('Intruder near gate').kind).toBe('person')
    expect(shapeFor('forklift in restricted zone').kind).toBe('vehicle')
    expect(shapeFor('campfire smoke').kind).toBe('smoke')
    expect(shapeFor('vehicle in fire lane').kind).toBe('vehicle')
    expect(shapeFor('vehicle fire').kind).toBe('fire')
    expect(shapeFor('quantum anomaly').kind).toBe('generic')
  })

  it('has coverage inside and none far outside for every shape', () => {
    const kinds = [
      'person',
      'animal',
      'vehicle',
      'box',
      'device',
      'opening',
      'panel',
      'crack',
      'smoke',
      'fire',
      'vegetation',
      'stain',
      'generic',
    ] as const
    kinds.forEach((k) => {
      expect(coverage(k, 0, 0, 4, 0, 0)).toBeGreaterThan(0)
      expect(coverage(k, 50, 50, 4, 0, 0)).toBe(0)
    })
  })
})

describe('ticket store', () => {
  it('redeems once, before expiry only', () => {
    let now = 0
    const store = createTicketStore(1000, () => now)
    const a = store.issue({ sessionToken: 's', siteId: 'x1', droneId: 'UAV-01' })
    expect(store.redeem(a.ticket)?.droneId).toBe('UAV-01')
    expect(store.redeem(a.ticket)).toBeNull()
    const b = store.issue({ sessionToken: 's', siteId: 'x1', droneId: 'UAV-01' })
    now = 1000
    expect(store.redeem(b.ticket)).toBeNull()
    expect(store.redeem('nope')).toBeNull()
  })
})
