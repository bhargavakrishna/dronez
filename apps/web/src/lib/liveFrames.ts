/** Takes pictures from a camera or stream as they come, for looking at and for showing a little later. */

const ANALYSE_SIDE = 1920
const SHOW_WIDTH = 1280
const TICK_MS = 100
const MAX_IN_FLIGHT = 2
/** A little more than the longest delay, and no more: these are large. */
const KEEP_S = 5

export interface LivePicture {
  readonly image: CanvasImageSource
  readonly width: number
  readonly height: number
}

interface Closable {
  close(): void
}

/** The last few seconds of a stream. */
export class FrameBuffer<T extends Closable = ImageBitmap> {
  #frames: readonly { readonly timeS: number; readonly picture: T }[] = []

  push(timeS: number, picture: T): void {
    const old = this.#frames.filter((f) => f.timeS < timeS - KEEP_S)
    this.#frames = [...this.#frames.slice(old.length), { timeS, picture }]
    old.forEach((f) => f.picture.close())
  }

  /** What the camera saw at this time, or the oldest picture still kept. */
  at(timeS: number): T | null {
    return (this.#frames.filter((f) => f.timeS <= timeS).at(-1) ?? this.#frames[0])?.picture ?? null
  }

  clear(): void {
    this.#frames.forEach((f) => f.picture.close())
    this.#frames = []
  }
}

export interface WatchOptions {
  /** null while there is no picture. */
  readonly read: () => LivePicture | null
  /** Seconds since the start. */
  readonly clock: () => number
  readonly signal: AbortSignal
  readonly stepS: number
  readonly onFrame: (timeS: number, picture: ImageBitmap) => void
  readonly onPicture: (timeS: number, jpeg: Blob) => Promise<void>
}

/** Runs until stopped. When the server is busy it skips pictures and never queues them, so it stays live. */
export function watchLive({ read, clock, signal, stepS, onFrame, onPicture }: WatchOptions): Promise<void> {
  const canvas = document.createElement('canvas')
  return new Promise<void>((resolve, reject) => {
    let inFlight = 0
    let lastS = -Infinity
    const end = (done: () => void): void => {
      clearInterval(timer)
      signal.removeEventListener('abort', onAbort)
      done()
    }
    const fail = (error: unknown): void => end(() => reject(error))
    const onAbort = (): void => end(resolve)
    const tick = (): void => {
      const picture = read()
      if (!picture) return
      const scale = Math.min(1, ANALYSE_SIDE / Math.max(picture.width, picture.height))
      canvas.width = Math.round(picture.width * scale)
      canvas.height = Math.round(picture.height * scale)
      const timeS = clock()
      try {
        canvas.getContext('2d')?.drawImage(picture.image, 0, 0, canvas.width, canvas.height)
      } catch {
        return // Between two pictures of a stream there may be nothing to draw.
      }
      createImageBitmap(canvas, { resizeWidth: Math.min(SHOW_WIDTH, canvas.width) }).then(
        (b) => (signal.aborted ? b.close() : onFrame(timeS, b)),
        () => undefined,
      )
      if (timeS - lastS < stepS || inFlight >= MAX_IN_FLIGHT) return
      lastS = timeS
      inFlight += 1
      canvas.toBlob(
        (jpeg) => {
          const looked = jpeg ? onPicture(timeS, jpeg) : Promise.resolve()
          looked.then(() => (inFlight -= 1), fail)
        },
        'image/jpeg',
        0.92,
      )
    }
    signal.addEventListener('abort', onAbort)
    const timer = setInterval(tick, TICK_MS)
  })
}
