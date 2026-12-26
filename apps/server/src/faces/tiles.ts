import sharp from 'sharp'
import type { RgbImage } from './align'
import type { FaceEngine } from './engine'
import { iou, YUNET_SIZE, type FaceBox } from './yunet'

/** Tiles overlap by this much, so a small face on a seam is whole in one of them. */
const OVERLAP = 128
/** Longest side, in pixels, below which different people start to look alike to the matcher. */
const SMALL_FACE_PX = 48
/** Measured on drone video from about 6 m: strangers this small often score 0.45 to 0.5. */
const SMALL_FACE_MARGIN = 0.1
const MAX_THRESHOLD = 0.95

/** Faces smaller than this inside the detector's 640 px picture are often missed. */
const DETECTABLE_PX = 12

type Detector = Pick<FaceEngine, 'detect'>

export function tileOrigins(length: number): readonly number[] {
  if (length <= YUNET_SIZE) return [0]
  const last = length - YUNET_SIZE
  const step = YUNET_SIZE - OVERLAP
  const count = Math.ceil(last / step)
  return [...Array.from({ length: count }, (_, i) => i * step), last]
}

const area = (b: FaceBox): number => b.w * b.h
function overlapShare(a: FaceBox, b: FaceBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? (w * h) / Math.min(area(a), area(b)) : 0
}

const isSameFace = (a: FaceBox, b: FaceBox): boolean => iou(a, b) > 0.3 || overlapShare(a, b) > 0.6

const shift = (b: FaceBox, dx: number, dy: number): FaceBox => ({
  ...b, x: b.x + dx, y: b.y + dy, landmarks: b.landmarks.map((p) => ({ x: p.x + dx, y: p.y + dy })),
})

/** A face touching an inner edge is cut off; the neighbouring tile or the whole picture has all of it. */
const isCut = (b: FaceBox, left: number, top: number, width: number, height: number, img: RgbImage): boolean =>
  (left > 0 && b.x <= 1) || (top > 0 && b.y <= 1) ||
  (left + width < img.width && b.x + b.w >= width - 1) || (top + height < img.height && b.y + b.h >= height - 1)

async function detectTile(engine: Detector, img: RgbImage, left: number, top: number): Promise<readonly FaceBox[]> {
  const width = Math.min(YUNET_SIZE, img.width - left)
  const height = Math.min(YUNET_SIZE, img.height - top)
  const data = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: 3 } })
    .extract({ left, top, width, height }).raw().toBuffer()
  const faces = await engine.detect({ data, width, height })
  return faces.filter((b) => !isCut(b, left, top, width, height, img)).map((b) => shift(b, left, top))
}

/**
 * The detector shrinks every picture to 640 px, which erases people seen from a drone. So look at the
 * whole picture for large faces and, when faces of `minFacePx` would be lost, at full-size tiles too.
 */
export async function detectInTiles(engine: Detector, img: RgbImage, minFacePx: number): Promise<readonly FaceBox[]> {
  const whole = await engine.detect(img)
  const shrink = YUNET_SIZE / Math.max(img.width, img.height)
  if (shrink >= 1 || minFacePx * shrink >= DETECTABLE_PX) return whole
  const tiles = tileOrigins(img.height).flatMap((top) => tileOrigins(img.width).map((left) => [left, top] as const))
  const found = await Promise.all(tiles.map(([left, top]) => detectTile(engine, img, left, top)))
  return [...whole, ...found.flat()]
    .reduce<readonly FaceBox[]>((kept, b) => (kept.some((k) => isSameFace(k, b)) ? kept : [...kept, b]), [])
}

/** `largestPx` is the best view of this person so far, so walking away does not withdraw a good match. */
export const matchThreshold = (base: number, largestPx: number): number =>
  largestPx < SMALL_FACE_PX ? Math.min(MAX_THRESHOLD, base + SMALL_FACE_MARGIN) : base
