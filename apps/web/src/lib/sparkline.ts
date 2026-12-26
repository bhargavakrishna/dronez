export interface SparkGeometry {
  readonly path: string
  readonly last: { readonly x: number; readonly y: number } | null
}

/** SVG path for a single-series sparkline. `domain` pins the y-scale so the line's height means something. */
export function sparkline(
  values: readonly number[],
  width: number,
  height: number,
  domain: readonly [number, number],
  pad = 2,
): SparkGeometry {
  if (values.length === 0) return { path: '', last: null }
  const [lo, hi] = domain
  const span = hi - lo || 1
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0
  const pts = values.map((v, i) => {
    const clamped = Math.min(hi, Math.max(lo, v))
    return { x: pad + i * step, y: pad + (1 - (clamped - lo) / span) * (height - pad * 2) }
  })
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  return { path, last: pts[pts.length - 1] ?? null }
}
