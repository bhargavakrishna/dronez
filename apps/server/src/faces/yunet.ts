/** Pure post-processing for the YuNet face detector (OpenCV zoo, 2023mar export). */

export interface Point {
  readonly x: number
  readonly y: number
}

export interface FaceBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly score: number
  /** Right eye, left eye, nose tip, right mouth corner, left mouth corner (the person's own right/left). */
  readonly landmarks: readonly Point[]
}

export const YUNET_SIZE = 640
const STRIDES = [8, 16, 32] as const

type Outputs = Readonly<Record<string, { readonly data: unknown } | undefined>>

const floats = (outputs: Outputs, name: string): Float32Array => {
  const data = outputs[name]?.data
  if (!(data instanceof Float32Array)) throw new Error(`Face detector output ${name} is missing`)
  return data
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

function decodeStride(outputs: Outputs, stride: number, minScore: number, scale: number): FaceBox[] {
  const cls = floats(outputs, `cls_${stride}`)
  const obj = floats(outputs, `obj_${stride}`)
  const box = floats(outputs, `bbox_${stride}`)
  const kps = floats(outputs, `kps_${stride}`)
  const cols = YUNET_SIZE / stride
  return Array.from(cls, (c, i) => ({ i, score: Math.sqrt(clamp01(c) * clamp01(obj[i]!)) }))
    .filter((c) => c.score >= minScore)
    .map(({ i, score }) => {
      const col = i % cols
      const row = Math.floor(i / cols)
      const px = (v: number): number => (v * stride) / scale
      const w = px(Math.exp(box[i * 4 + 2]!))
      const h = px(Math.exp(box[i * 4 + 3]!))
      return {
        x: px(col + box[i * 4]!) - w / 2,
        y: px(row + box[i * 4 + 1]!) - h / 2,
        w,
        h,
        score,
        landmarks: Array.from({ length: 5 }, (_, k) => ({
          x: px(col + kps[i * 10 + k * 2]!),
          y: px(row + kps[i * 10 + k * 2 + 1]!),
        })),
      }
    })
}

type Rect = Pick<FaceBox, 'x' | 'y' | 'w' | 'h'>

export function iou(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (w <= 0 || h <= 0) return 0
  return (w * h) / (a.w * a.h + b.w * b.h - w * h)
}

/** `scale` = model pixels per source pixel, so boxes come back in source pixels, best first. */
export function decodeFaces(outputs: Outputs, scale: number, minScore = 0.7, maxFaces = 50): readonly FaceBox[] {
  return STRIDES.flatMap((s) => decodeStride(outputs, s, minScore, scale))
    .sort((a, b) => b.score - a.score)
    .reduce<FaceBox[]>((kept, f) => (kept.some((k) => iou(k, f) > 0.3) ? kept : [...kept, f]), [])
    .slice(0, maxFaces)
}
