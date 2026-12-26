import type { Alert, Detection, SnapshotMessage } from '@dronez/contract'
import { faceText, formatConfidence } from './detections'

export type StreamEventKind =
  'detected' | 'confirmed' | 'lost' | 'reacquired' | 'resolved' | 'alert' | 'escalated' | 'cleared' | 'face_match'

export interface StreamEvent {
  readonly key: string
  readonly t: number
  readonly kind: StreamEventKind
  readonly tone: 'info' | 'warning' | 'critical' | 'good' | 'muted'
  readonly text: string
  /** What clicking the event should focus. */
  readonly ref: { readonly type: 'detection' | 'drone'; readonly id: string }
}

export const EVENT_LOG_MAX = 200

const detEvent = (
  t: number,
  d: Detection,
  kind: StreamEventKind,
  text: string,
  tone: StreamEvent['tone'],
): StreamEvent => ({
  key: `${t}:${d.id}:${kind}`,
  t,
  kind,
  tone,
  text,
  ref: { type: 'detection', id: d.id },
})

function detectionEvents(prev: readonly Detection[], next: readonly Detection[], t: number): StreamEvent[] {
  const before = new Map(prev.map((d) => [d.id, d]))
  const now = new Set(next.map((d) => d.id))
  // A live anomaly vanishing (not fading through "lost") means the source cleared it.
  const resolved = prev
    .filter((d) => !now.has(d.id) && d.status === 'tracking')
    .map((d) => detEvent(t, d, 'resolved', `${d.label} on ${d.confirmedBy.join(', ')} resolved`, 'good'))
  return [
    ...resolved,
    ...next.flatMap((d): StreamEvent[] => {
      const p = before.get(d.id)
      const who = d.confirmedBy.join(', ')
      if (!p) {
        const found = detEvent(
          t,
          d,
          'detected',
          `${d.label} detected by ${who} (${formatConfidence(d.confidence)})`,
          d.severity,
        )
        return d.face?.status === 'match'
          ? [found, detEvent(t, d, 'face_match', `${d.label}: ${faceText(d.face)}`, 'critical')]
          : [found]
      }
      const out: StreamEvent[] = []
      if (p.corroboration === 'single' && d.corroboration === 'swarm')
        out.push(detEvent(t, d, 'confirmed', `${d.label} confirmed by swarm: ${who}`, 'good'))
      if (p.status === 'tracking' && d.status === 'lost')
        out.push(detEvent(t, d, 'lost', `${d.label} lost from view`, 'muted'))
      if (d.face?.status === 'match' && (p.face?.status !== 'match' || p.face.subjectId !== d.face.subjectId))
        out.push(detEvent(t, d, 'face_match', `${d.label}: ${faceText(d.face)}`, 'critical'))
      if (p.status === 'lost' && d.status === 'tracking')
        out.push(
          detEvent(
            t,
            d,
            'reacquired',
            `${d.label} reacquired by ${d.observers.map((o) => o.droneId).join(', ')}`,
            d.severity,
          ),
        )
      return out
    }),
  ]
}

const alertEvent = (
  t: number,
  a: Alert,
  kind: StreamEventKind,
  text: string,
  tone: StreamEvent['tone'],
): StreamEvent => ({
  key: `${t}:${a.id}:${kind}`,
  t,
  kind,
  tone,
  text,
  ref: { type: 'drone', id: a.droneId },
})

function alertEvents(prev: readonly Alert[], next: readonly Alert[], t: number): StreamEvent[] {
  const before = new Map(prev.map((a) => [a.id, a]))
  const now = new Set(next.map((a) => a.id))
  const raised = next.flatMap((a): StreamEvent[] => {
    const p = before.get(a.id)
    if (!p) return [alertEvent(t, a, 'alert', `${a.droneId}: ${a.message}`, a.severity)]
    if (p.severity === 'warning' && a.severity === 'critical')
      return [alertEvent(t, a, 'escalated', `${a.droneId}: ${a.message} (now critical)`, 'critical')]
    return []
  })
  const cleared = prev
    .filter((a) => !now.has(a.id))
    .map((a) => alertEvent(t, a, 'cleared', `${a.droneId}: ${a.kind.replace(/_/g, ' ')} cleared`, 'good'))
  return [...raised, ...cleared]
}

/** Turns two consecutive snapshots into human-readable stream events. */
export function diffEvents(prev: SnapshotMessage | null, next: SnapshotMessage): readonly StreamEvent[] {
  if (!prev || next.timeS < prev.timeS) return []
  return [
    ...detectionEvents(prev.detections, next.detections, next.timeS),
    ...alertEvents(prev.alerts, next.alerts, next.timeS),
  ]
}

const seqOf = (e: StreamEvent | undefined): number => (e ? Number(e.key.split('#')[0]) || 0 : 0)

/**
 * Newest first, bounded. Each entry's key gets a log-wide sequence prefix, so a simulator
 * restart that replays identical events (same seed, same times) never collides with old entries.
 */
export function appendEvents(
  log: readonly StreamEvent[],
  events: readonly StreamEvent[],
  max = EVENT_LOG_MAX,
): readonly StreamEvent[] {
  if (events.length === 0) return log
  const start = seqOf(log[0]) + 1
  const stamped = events.map((e, i) => ({ ...e, key: `${start + i}#${e.key}` }))
  return [...stamped.reverse(), ...log].slice(0, max)
}
