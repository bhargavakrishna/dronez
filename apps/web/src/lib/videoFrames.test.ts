import { afterEach, describe, expect, it, vi } from 'vitest'
import { lookAt, playThrough } from './videoFrames'

/** A video whose frames the test shows by hand. */
class FakeVideo {
  videoWidth = 3840
  videoHeight = 2160
  paused = true
  ended = false
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  #next: ((now: number, m: { mediaTime: number }) => void) | null = null
  play = vi.fn(async () => void (this.paused = false))
  pause = vi.fn(() => void (this.paused = true))
  removeAttribute = vi.fn()
  load = vi.fn()
  broken = false
  currentTime = 0
  /** Every wait is answered at once, as if loading and seeking took no time. */
  addEventListener(event: string, f: () => void): void {
    if ((event === 'error') === this.broken) setTimeout(f, 0)
  }
  requestVideoFrameCallback(f: (now: number, m: { mediaTime: number }) => void): void {
    this.#next = f
  }
  show(mediaTime: number): void {
    this.#next?.(0, { mediaTime })
  }
  end(): void {
    this.ended = true
    this.onended?.()
  }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const video = new FakeVideo()
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (f: (b: Blob) => void) => f(new Blob(['x'])) }
  vi.stubGlobal('document', { createElement: (tag: string) => (tag === 'video' ? video : canvas) })
  const asked: number[] = []
  const answers: (() => void)[] = []
  const stop = new AbortController()
  const done = playThrough('blob:x', {
    signal: stop.signal, stepS: 0.4, speed: 1,
    onPicture: (t) => new Promise((resolve) => (asked.push(t), answers.push(resolve))),
  })
  return { video, canvas, asked, answers, stop, done }
}

afterEach(() => vi.unstubAllGlobals())

describe('playThrough', () => {
  it('looks at every step, holds the video while the server is behind, and ends after the last answer', async () => {
    const { video, canvas, asked, answers, done } = setup()
    for (const t of [0, 0.2, 0.4, 0.8]) video.show(t)
    await settle()
    expect(asked).toEqual([0, 0.4])
    expect(canvas.width).toBe(1920)
    expect(video.paused).toBe(false)
    video.show(1.1)
    expect(video.paused).toBe(true)
    answers[0]!()
    await settle()
    expect(asked).toEqual([0, 0.4, 1.1])
    expect(video.paused).toBe(false)

    let finished = false
    void done.then(() => (finished = true))
    video.end()
    answers[1]!()
    await settle()
    expect(finished).toBe(false)
    answers[2]!()
    await done
    expect(video.load).toHaveBeenCalled()
  })
  it('looks at chosen moments one by one', async () => {
    const { video, stop, done } = setup()
    stop.abort()
    await done
    const seen: number[] = []
    const onPicture = async (t: number) => void seen.push(t)
    await lookAt('blob:x', [1, 2], { signal: new AbortController().signal, onPicture })
    await lookAt('blob:x', [], { signal: new AbortController().signal, onPicture })
    expect(seen).toEqual([1, 2])
    video.broken = true
    await expect(lookAt('blob:x', [3], { signal: new AbortController().signal, onPicture })).rejects.toThrow('could not be read')
  })
  it('stops when told to and reports an unreadable video', async () => {
    const first = setup()
    first.stop.abort()
    await first.done
    first.video.show(0)
    expect(first.asked).toEqual([])
    const second = setup()
    second.video.onerror?.()
    await expect(second.done).rejects.toThrow('could not be read')
  })
})
