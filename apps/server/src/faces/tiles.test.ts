import { describe, expect, it } from 'vitest'
import type { RgbImage } from './align'
import { detectInTiles, matchThreshold, tileOrigins } from './tiles'
import { YUNET_SIZE, type FaceBox } from './yunet'

const SMALLEST_SEEN = 8

/** White squares on black stand for faces. */
function picture(width: number, height: number, squares: readonly { x: number; y: number; s: number }[]): RgbImage {
  const data = Buffer.alloc(width * height * 3)
  squares.forEach(({ x, y, s }) => {
    for (let r = y; r < y + s; r++) data.fill(255, (r * width + x) * 3, (r * width + x + s) * 3)
  })
  return { data, width, height }
}

/** Like the real detector: shrinks the picture to 640 px and misses what is then too small. */
const detector = {
  detect: async ({ data, width, height }: RgbImage): Promise<readonly FaceBox[]> => {
    const found: FaceBox[] = []
    const lit = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 3] === 255
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!lit(x, y) || lit(x - 1, y) || lit(x, y - 1)) continue
      let w = 0
      let h = 0
      while (lit(x + w, y)) w++
      while (lit(x, y + h)) h++
      const shrink = Math.min(1, YUNET_SIZE / Math.max(width, height))
      if (Math.min(w, h) * shrink >= SMALLEST_SEEN) found.push({ x, y, w, h, score: 0.8, landmarks: [{ x: x + 1, y: y + 1 }] })
    }
    return found
  },
}

describe('searching a large picture in tiles', () => {
  it('covers the whole picture, with overlap', () => {
    expect(tileOrigins(600)).toEqual([0])
    expect(tileOrigins(1280)).toEqual([0, 512, 640])
  })
  it('finds a face that shrinking the picture would erase, in the right place', async () => {
    const img = picture(1920, 1080, [{ x: 1500, y: 900, s: 20 }])
    expect(await detector.detect(img)).toEqual([])
    expect(await detectInTiles(detector, img, 20)).toMatchObject([{ x: 1500, y: 900, w: 20, h: 20, landmarks: [{ x: 1501, y: 901 }] }])
  })
  it('reports each face once, whole, even where tiles overlap or cut through it', async () => {
    const img = picture(1920, 1080, [{ x: 560, y: 480, s: 40 }, { x: 600, y: 60, s: 300 }])
    const faces = await detectInTiles(detector, img, 20)
    expect(faces.map((f) => f.w).sort((a, b) => a - b)).toEqual([40, 300])
  })
  it('looks only once when shrinking cannot hide a face we would accept: tiles cost several times more', async () => {
    const looks = async (width: number, height: number, minFacePx: number): Promise<number> => {
      let calls = 0
      await detectInTiles({ detect: async () => (calls++, []) }, picture(width, height, []), minFacePx)
      return calls
    }
    expect(await looks(640, 360, 24)).toBe(1)
    expect(await looks(1280, 720, 32)).toBe(1)
    expect(await looks(1920, 1080, 24)).toBe(9)
  })
})

describe('match threshold', () => {
  it('asks for a stronger match when the face was only ever small', () => {
    expect(matchThreshold(0.45, 30)).toBeCloseTo(0.55)
    expect(matchThreshold(0.45, 60)).toBe(0.45)
    expect(matchThreshold(0.92, 30)).toBeLessThanOrEqual(0.95)
  })
})
