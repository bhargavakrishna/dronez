import type { Point } from './yunet'

export interface RgbImage {
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
}

export const ALIGNED_SIZE = 112

/** Where the five landmarks sit in the 112x112 crop the embedding model was trained on. */
const TEMPLATE: readonly Point[] = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
]

/** x' = a*x - b*y + tx, y' = b*x + a*y + ty */
export interface Similarity {
  readonly a: number
  readonly b: number
  readonly tx: number
  readonly ty: number
}

const mean = (ps: readonly Point[]): Point => ({
  x: ps.reduce((s, p) => s + p.x, 0) / ps.length,
  y: ps.reduce((s, p) => s + p.y, 0) / ps.length,
})

/** Least-squares rotation + uniform scale + shift taking `from` onto `to`. */
export function fitSimilarity(from: readonly Point[], to: readonly Point[] = TEMPLATE): Similarity {
  const f = mean(from)
  const t = mean(to)
  const sums = from.reduce(
    (s, p, i) => {
      const [x, y, u, v] = [p.x - f.x, p.y - f.y, to[i]!.x - t.x, to[i]!.y - t.y]
      return { dot: s.dot + x * u + y * v, cross: s.cross + x * v - y * u, norm: s.norm + x * x + y * y }
    },
    { dot: 0, cross: 0, norm: 0 },
  )
  if (sums.norm < 1e-6) throw new Error('Face landmarks are degenerate')
  const a = sums.dot / sums.norm
  const b = sums.cross / sums.norm
  return { a, b, tx: t.x - a * f.x + b * f.y, ty: t.y - b * f.x - a * f.y }
}

/** Warps the face upright into the standard crop (bilinear; black outside the source). */
export function alignFace(img: RgbImage, landmarks: readonly Point[]): RgbImage {
  const { a, b, tx, ty } = fitSimilarity(landmarks)
  const det = a * a + b * b
  const out = new Uint8Array(ALIGNED_SIZE * ALIGNED_SIZE * 3)
  const at = (x: number, y: number, c: number): number =>
    x < 0 || y < 0 || x >= img.width || y >= img.height ? 0 : img.data[(y * img.width + x) * 3 + c]!
  for (let v = 0; v < ALIGNED_SIZE; v++) {
    for (let u = 0; u < ALIGNED_SIZE; u++) {
      const sx = (a * (u - tx) + b * (v - ty)) / det
      const sy = (-b * (u - tx) + a * (v - ty)) / det
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const fx = sx - x0
      const fy = sy - y0
      for (let c = 0; c < 3; c++) {
        const top = at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx
        const bottom = at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx
        out[(v * ALIGNED_SIZE + u) * 3 + c] = Math.round(top * (1 - fy) + bottom * fy)
      }
    }
  }
  return { data: out, width: ALIGNED_SIZE, height: ALIGNED_SIZE }
}
