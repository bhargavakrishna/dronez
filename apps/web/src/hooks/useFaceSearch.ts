import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, type Api } from '../lib/api'
import { cropFace } from '../lib/faceCrop'
import { FrameBuffer, watchLive } from '../lib/liveFrames'
import type { LiveSource } from '../lib/liveSources'
import { lookAt, playThrough } from '../lib/videoFrames'
import { addSample, answeredUntil, recheckTimes, sampleSpeed, sampleStep, trimSamples, type VideoSample } from '../lib/videoSearch'

export type FindSource =
  | { readonly kind: 'file'; readonly url: string; readonly durationS: number }
  | { readonly kind: 'live'; readonly open: (signal: AbortSignal) => Promise<LiveSource> | LiveSource }

/** The clearest look at a person so far. */
export interface BestLook {
  readonly picture: string
  readonly similarity: number
}

export interface FaceSearch {
  readonly status: 'idle' | 'running' | 'done'
  /** False when a search ended before it had seen everything. */
  readonly complete: boolean
  readonly samples: readonly VideoSample[]
  /** The video can be shown up to here with every box in place. */
  readonly readyS: number
  readonly looks: Readonly<Record<string, BestLook>>
  /** Pictures of a live source, waiting for their boxes. */
  readonly frames: FrameBuffer
  /** When a live search began, in milliseconds since 1970. */
  readonly startedAt: number
  readonly start: (source: FindSource, ids: readonly string[]) => Promise<void>
  /** Keeps what was found so far. */
  readonly stop: () => void
  readonly reset: () => void
}

const TRIES = 5
const RETRY_MS = 700
/** A live search can run all day. */
const MAX_LIVE_SAMPLES = 6000

/** No network, too many requests, or a server that is busy or restarting. */
const PASSING = [0, 429, 502, 503, 504]

/** A short problem must not end a search that is halfway through. */
async function withRetry<T>(call: () => Promise<T>, signal: AbortSignal, tries = TRIES): Promise<T> {
  try {
    return await call()
  } catch (error) {
    const passing = error instanceof ApiError && PASSING.includes(error.status)
    if (!passing || signal.aborted || tries <= 1) throw error
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS * 2 ** (TRIES - tries)))
    return withRetry(call, signal, tries - 1)
  }
}

/** Looks for people in a video file or a live stream, asking the server about one picture at a time. */
export function useFaceSearch(api: Api, token: string): FaceSearch {
  const [status, setStatus] = useState<FaceSearch['status']>('idle')
  const [complete, setComplete] = useState(false)
  const [samples, setSamples] = useState<readonly VideoSample[]>([])
  const [readyS, setReadyS] = useState(0)
  const [looks, setLooks] = useState<FaceSearch['looks']>({})
  const [startedAt, setStartedAt] = useState(0)
  const frames = useMemo(() => new FrameBuffer(), [])
  const running = useRef<AbortController | null>(null)

  const stop = useCallback(() => running.current?.abort(), [])
  useEffect(
    () => () => {
      stop()
      frames.clear()
    },
    [stop, frames],
  )

  const clear = useCallback(() => {
    frames.clear()
    setComplete(false)
    setSamples([])
    setReadyS(0)
    setLooks({})
  }, [frames])

  const reset = useCallback(() => {
    stop()
    running.current = null
    setStatus('idle')
    clear()
  }, [stop, clear])

  const start = useCallback(
    async (source: FindSource, ids: readonly string[]) => {
      stop()
      const own = new AbortController()
      const { signal } = own
      running.current = own
      clear()
      const began = Date.now()
      setStartedAt(began)
      setStatus('running')
      const waiting = new Set<number>()
      /** Everything has been looked at once; what follows only makes sure. */
      let whole = false
      let answered: readonly VideoSample[] = []

      const onPicture = async (timeS: number, jpeg: Blob): Promise<void> => {
        waiting.add(timeS)
        const faces = await withRetry(() => api.findInPicture(token, ids, jpeg, signal), signal)
        if (signal.aborted) return
        waiting.delete(timeS)
        answered = addSample(answered, { timeS, faces })
        if (source.kind === 'live') answered = trimSamples(answered, MAX_LIVE_SAMPLES)
        setSamples(answered)
        if (!whole) setReadyS(answeredUntil(answered, [...waiting]))
        for (const face of faces) {
          const { subjectId, similarity } = face
          if (!subjectId) continue
          void cropFace(jpeg, face).then(
            (picture) =>
              !signal.aborted &&
              setLooks((l) => ((l[subjectId]?.similarity ?? 0) >= similarity ? l : { ...l, [subjectId]: { picture, similarity } })),
            () => undefined,
          )
        }
      }

      const searchFile = async (url: string, durationS: number): Promise<void> => {
        const stepS = sampleStep(durationS)
        await playThrough(url, { signal, stepS, speed: sampleSpeed(durationS), onPicture })
        if (signal.aborted) return
        whole = true
        setReadyS(durationS)
        await lookAt(url, recheckTimes(answered, stepS, durationS, ids), { signal, onPicture })
        if (!signal.aborted) setComplete(true)
      }
      const searchLive = async (open: (signal: AbortSignal) => Promise<LiveSource> | LiveSource): Promise<void> => {
        const opening = Promise.resolve(open(signal))
        const stopped = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null)))
        const live = await Promise.race([opening, stopped])
        if (!live) return void opening.then((late) => late.stop(), () => undefined)
        try {
          const clock = (): number => (Date.now() - began) / 1000
          await watchLive({ read: live.read, clock, signal, stepS: sampleStep(0), onFrame: (t, p) => frames.push(t, p), onPicture })
        } finally {
          live.stop()
        }
      }

      try {
        await (source.kind === 'file' ? searchFile(source.url, source.durationS) : searchLive(source.open))
      } catch (error) {
        if (!signal.aborted) throw error
      } finally {
        // A newer search or a reset has its own state.
        if (running.current === own) setStatus('done')
      }
    },
    [api, token, stop, clear, frames],
  )

  return { status, complete, samples, readyS, looks, frames, startedAt, start, stop, reset }
}
