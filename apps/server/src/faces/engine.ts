import { join } from 'node:path'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import sharp from 'sharp'
import { alignFace, ALIGNED_SIZE, type RgbImage } from './align'
import { EMBEDDING_DIM, FACE_MODELS } from './models'
import { decodeFaces, YUNET_SIZE, type FaceBox, type Point } from './yunet'

/** Refuses decompression bombs: a small file can claim enormous dimensions. */
const MAX_PIXELS = 40_000_000

export interface FaceEngine {
  /** Faces in source pixels, best first. */
  detect(image: RgbImage): Promise<readonly FaceBox[]>
  /** Unit-length identity vector for one face. */
  embed(image: RgbImage, landmarks: readonly Point[]): Promise<readonly number[]>
}

/** sharp can also open SVG, TIFF, PDF and more: needless attack surface here. */
const ALLOWED_FORMATS = new Set<string | undefined>(['jpeg', 'png', 'webp'])

export async function decodeImage(bytes: Buffer, maxSide?: number): Promise<RgbImage> {
  const input = sharp(bytes, { limitInputPixels: MAX_PIXELS })
  const { format } = await input.metadata()
  if (!ALLOWED_FORMATS.has(format)) throw new Error('Unsupported image format')
  const base = input.rotate()
  const sized = maxSide
    ? base.resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    : base
  const { data, info } = await sized.removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 3) throw new Error('Unsupported image format')
  return { data, width: info.width, height: info.height }
}

/** Both models take planar BGR, 0-255. */
function toBgrPlanar({ data, width, height }: RgbImage): Float32Array {
  const n = width * height
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    out[i] = data[i * 3 + 2]!
    out[n + i] = data[i * 3 + 1]!
    out[2 * n + i] = data[i * 3]!
  }
  return out
}

async function letterbox(image: RgbImage): Promise<{ readonly boxed: RgbImage; readonly scale: number }> {
  const scale = Math.min(YUNET_SIZE / image.width, YUNET_SIZE / image.height)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const data = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
    .resize(width, height, { fit: 'fill' })
    .extend({ right: YUNET_SIZE - width, bottom: YUNET_SIZE - height, background: '#000' })
    .raw()
    .toBuffer()
  return { boxed: { data, width: YUNET_SIZE, height: YUNET_SIZE }, scale }
}

export const normalise = (v: readonly number[]): readonly number[] => {
  const norm = Math.hypot(...v)
  if (!(norm > 0)) throw new Error('Face embedding is empty')
  return v.map((x) => x / norm)
}

/** Inference runs on onnxruntime's own threads, so telemetry and heartbeats are not held up. */
export async function createFaceEngine(dir: string): Promise<FaceEngine> {
  const load = (file: string): Promise<InferenceSession> =>
    InferenceSession.create(join(dir, file), { intraOpNumThreads: 2, logSeverityLevel: 3 })
  const [detector, embedder] = await Promise.all([load(FACE_MODELS.detector.file), load(FACE_MODELS.embedder.file)])
  return {
    async detect(image) {
      const { boxed, scale } = await letterbox(image)
      const input = new Tensor('float32', toBgrPlanar(boxed), [1, 3, YUNET_SIZE, YUNET_SIZE])
      return decodeFaces(await detector.run({ [detector.inputNames[0]!]: input }), scale)
    },
    async embed(image, landmarks) {
      const crop = toBgrPlanar(alignFace(image, landmarks))
      const input = new Tensor('float32', crop, [1, 3, ALIGNED_SIZE, ALIGNED_SIZE])
      const out = (await embedder.run({ [embedder.inputNames[0]!]: input }))[embedder.outputNames[0]!]
      if (!(out?.data instanceof Float32Array) || out.data.length !== EMBEDDING_DIM) {
        throw new Error('Face embedder returned an unexpected shape')
      }
      return normalise([...out.data])
    },
  }
}
