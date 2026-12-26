/** Reads pictures out of a video file while it plays, without showing it. */

const MAX_SIDE = 1920
/** Two at the server at once keeps it busy without a queue. */
const MAX_IN_FLIGHT = 2
/** When the server is slower than the video, look this seldom at most and then let the video wait. */
const MAX_STEP_S = 0.6
const SEEK_TIMEOUT_MS = 10_000

function grabFrame(video: HTMLVideoElement): Promise<Blob> {
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(video.videoWidth * scale)
  canvas.height = Math.round(video.videoHeight * scale)
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read a picture from the video'))), 'image/jpeg', 0.92),
  )
}

export interface PlayOptions {
  readonly signal: AbortSignal
  readonly stepS: number
  /** Above 1 for long videos. */
  readonly speed: number
  readonly onPicture: (timeS: number, jpeg: Blob) => Promise<void>
}

/** Resolves when the whole video has been looked at, or when stopped. */
export function playThrough(url: string, { signal, stepS, speed, onPicture }: PlayOptions): Promise<void> {
  const video = document.createElement('video')
  const maxStepS = Math.max(MAX_STEP_S, stepS)
  return new Promise<void>((resolve, reject) => {
    let inFlight = 0
    let lastS = -Infinity
    let shownS = 0
    let waiting = false
    let settled = false

    const settle = (done: () => void): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      video.pause()
      video.removeAttribute('src')
      video.load()
      done()
    }
    const fail = (error: unknown): void => settle(() => reject(error))
    const onAbort = (): void => settle(resolve)
    const play = (): void =>
      void video.play().catch((e: unknown) => !(e instanceof DOMException && e.name === 'AbortError') && fail(e))

    const take = (timeS: number): void => {
      lastS = timeS
      inFlight += 1
      grabFrame(video)
        .then((jpeg) => onPicture(timeS, jpeg))
        .then(() => {
          inFlight -= 1
          if (settled) return
          if (video.ended) return inFlight === 0 ? settle(resolve) : undefined
          if (!waiting) return
          waiting = false
          take(shownS)
          play()
        }, fail)
    }
    const onFrame = (_now: number, { mediaTime }: VideoFrameCallbackMetadata): void => {
      if (settled) return
      shownS = mediaTime
      const sinceS = mediaTime - lastS
      if (sinceS >= stepS - 0.01) {
        if (inFlight < MAX_IN_FLIGHT) take(mediaTime)
        else if (sinceS >= maxStepS) {
          waiting = true
          video.pause()
        }
      }
      video.requestVideoFrameCallback(onFrame)
    }

    signal.addEventListener('abort', onAbort)
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.playbackRate = speed
    video.defaultPlaybackRate = speed
    video.onerror = () => fail(new Error('The video could not be read'))
    video.onended = () => {
      if (inFlight === 0) settle(resolve)
    }
    video.src = url
    video.requestVideoFrameCallback(onFrame)
    play()
  })
}

function happened(video: HTMLVideoElement, event: 'loadeddata' | 'seeked'): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The video stopped responding')), SEEK_TIMEOUT_MS)
    const end = (done: () => void) => () => (clearTimeout(timer), done())
    video.addEventListener(event, end(resolve), { once: true })
    video.addEventListener('error', end(() => reject(new Error('The video could not be read'))), { once: true })
  })
}

/** Looks at chosen moments, one after another. */
export async function lookAt(url: string, timesS: readonly number[], { signal, onPicture }: Pick<PlayOptions, 'signal' | 'onPicture'>): Promise<void> {
  if (timesS.length === 0) return
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  try {
    const loaded = happened(video, 'loadeddata')
    video.src = url
    await loaded
    for (const timeS of timesS) {
      if (signal.aborted) return
      const arrived = happened(video, 'seeked')
      video.currentTime = timeS
      await arrived
      await onPicture(timeS, await grabFrame(video))
    }
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}
