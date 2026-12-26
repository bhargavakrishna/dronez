import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrameBuffer, watchLive } from './liveFrames'

const picture = () => ({ close: vi.fn() })

describe('FrameBuffer', () => {
  it('shows what the camera saw at a time and lets go of old pictures', () => {
    const buffer = new FrameBuffer<ReturnType<typeof picture>>()
    expect(buffer.at(1)).toBeNull()
    const [a, b, c] = [picture(), picture(), picture()]
    buffer.push(0, a)
    buffer.push(1, b)
    expect(buffer.at(0.9)).toBe(a)
    expect(buffer.at(-1)).toBe(a)
    buffer.push(5.5, c)
    expect(a.close).toHaveBeenCalled()
    expect(b.close).not.toHaveBeenCalled()
    buffer.clear()
    expect(c.close).toHaveBeenCalled()
  })
})

describe('watchLive', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (f: (b: Blob) => void) => f(new Blob(['x'])) }
    vi.stubGlobal('document', { createElement: () => canvas })
    vi.stubGlobal('createImageBitmap', async () => picture())
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const begin = (onPicture: (t: number) => Promise<void>, read = () => ({ image: {} as CanvasImageSource, width: 640, height: 480 }) as never) => {
    const stop = new AbortController()
    const t0 = Date.now()
    const onFrame = vi.fn()
    const done = watchLive({ read, clock: () => (Date.now() - t0) / 1000, signal: stop.signal, stepS: 0.4, onFrame, onPicture })
    return { stop, onFrame, done }
  }

  it('skips pictures while the server is busy instead of queueing them', async () => {
    const asked: number[] = []
    const { stop, onFrame, done } = begin((t) => (asked.push(t), new Promise(() => undefined)))
    await vi.advanceTimersByTimeAsync(2000)
    expect(asked).toEqual([0.1, 0.5])
    expect(onFrame).toHaveBeenCalledTimes(20)
    stop.abort()
    await done
    await vi.advanceTimersByTimeAsync(500)
    expect(onFrame).toHaveBeenCalledTimes(20)
  })
  it('waits for a picture and reports a failed answer', async () => {
    const none = begin(async () => undefined, () => null as never)
    await vi.advanceTimersByTimeAsync(500)
    expect(none.onFrame).not.toHaveBeenCalled()
    none.stop.abort()
    await none.done
    const failing = begin(() => Promise.reject(new Error('gone')))
    const checked = expect(failing.done).rejects.toThrow('gone')
    await vi.advanceTimersByTimeAsync(200)
    await checked
  })
})
