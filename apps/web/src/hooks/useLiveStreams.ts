import type { SnapshotMessage } from '@dronez/contract'
import { useState } from 'react'
import { appendEvents, diffEvents, type StreamEvent } from '../lib/events'
import { appendHistory, type TelemetryHistory } from '../lib/history'

interface StreamsState {
  readonly last: SnapshotMessage | null
  readonly history: TelemetryHistory
  readonly events: readonly StreamEvent[]
}

const INITIAL: StreamsState = { last: null, history: new Map(), events: [] }

/** Derives rolling telemetry history and a human-readable event stream from the snapshot feed. */
export function useLiveStreams(snapshot: SnapshotMessage | null): Omit<StreamsState, 'last'> {
  const [state, setState] = useState<StreamsState>(INITIAL)

  // Derived while rendering, not in an effect: on a busy machine an effect here chains with the next
  // snapshot's and React reports an endless update loop.
  if (snapshot && snapshot !== state.last) {
    setState({
      last: snapshot,
      history: appendHistory(state.history, snapshot),
      events: appendEvents(state.events, diffEvents(state.last, snapshot)),
    })
  }

  return { history: state.history, events: state.events }
}
