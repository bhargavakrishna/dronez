import sharp from 'sharp'
import type { RgbImage } from './align'
import type { FaceBox } from './yunet'

/**
 * Deterministic clean-up only: upscale, contrast stretch, sharpen. Every pixel is
 * derived from what the camera saw. Generative "face restoration" is deliberately not used: it
 * invents plausible features, which would make a stranger look like the person on the watchlist.
 */
export const ENHANCED_FACE_PX = 256
const MARGIN = 0.45

const raw = (i: RgbImage) => sharp(i.data, { raw: { width: i.width, height: i.height, channels: 3 } })

export function cropRegion(img: RgbImage, box: FaceBox, margin = MARGIN) {
  const side = Math.max(box.w, box.h) * (1 + margin * 2)
  const left = Math.max(0, Math.floor(box.x + box.w / 2 - side / 2))
  const top = Math.max(0, Math.floor(box.y + box.h / 2 - side / 2))
  return {
    left,
    top,
    width: Math.max(1, Math.min(img.width - left, Math.ceil(side))),
    height: Math.max(1, Math.min(img.height - top, Math.ceil(side))),
  }
}

export interface FaceCrops {
  /** Exactly what the camera saw. */
  readonly original: Buffer
  readonly enhanced: Buffer
}

export async function cropFace(img: RgbImage, box: FaceBox): Promise<FaceCrops> {
  const region = cropRegion(img, box)
  const face = Math.max(box.w, box.h)
  const factor = Math.max(1, Math.min(4, ENHANCED_FACE_PX / face))
  const original = await raw(img).extract(region).jpeg({ quality: 92 }).toBuffer()
  // No denoise filter: it was measured to erase the detail that matching needs on small faces.
  // Noise is handled by comparing several frames instead.
  const enhanced = await raw(img)
    .extract(region)
    .resize(Math.round(region.width * factor), Math.round(region.height * factor), { kernel: 'lanczos3' })
    .normalise({ lower: 1, upper: 99 })
    .sharpen({ sigma: 1.1 })
    .jpeg({ quality: 90 })
    .toBuffer()
  return { original, enhanced }
}
