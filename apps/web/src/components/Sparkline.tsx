import { sparkline } from '../lib/sparkline'

interface SparklineProps {
  readonly label: string
  readonly values: readonly number[]
  readonly domain: readonly [number, number]
  readonly format: (v: number) => string
  readonly color: string
}

const W = 120
const H = 28

/** Single-series trend: fixed domain so the slope is honest; current value as text, min/max on hover. */
export function Sparkline({ label, values, domain, format, color }: SparklineProps) {
  const { path, last } = sparkline(values, W, H, domain)
  const current = values[values.length - 1]
  const summary =
    values.length > 0 ? `${label}: now ${format(current!)}, min ${format(Math.min(...values))}, max ${format(Math.max(...values))} (last 30 s)` : label
  return (
    <div className="spark">
      <span className="spark-label">{label}</span>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={summary}>
        <title>{summary}</title>
        <line x1="0" x2={W} y1={H - 1} y2={H - 1} className="spark-base" />
        <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {last && <circle cx={last.x} cy={last.y} r="3" fill={color} stroke="var(--panel)" strokeWidth="2" />}
      </svg>
      <span className="spark-value">{current === undefined ? '–' : format(current)}</span>
    </div>
  )
}
