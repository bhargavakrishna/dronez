import type { FoundFace } from '@dronez/contract'

const SIDE = 160

/** The face with some room around it, as a small picture. */
export async function cropFace(jpeg: Blob, { bbox: b }: FoundFace): Promise<string> {
  const image = await createImageBitmap(jpeg)
  const side = Math.max(b.w * image.width, b.h * image.height) * 1.7
  const canvas = document.createElement('canvas')
  canvas.width = SIDE
  canvas.height = SIDE
  canvas
    .getContext('2d')
    ?.drawImage(image, (b.x + b.w / 2) * image.width - side / 2, (b.y + b.h / 2) * image.height - side / 2, side, side, 0, 0, SIDE, SIDE)
  image.close()
  return canvas.toDataURL('image/jpeg', 0.9)
}
