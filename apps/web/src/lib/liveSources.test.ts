import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from './api'
import { openDroneCamera, openWebcam, openWebRtc } from './liveSources'

class FakeImage {
  static last: FakeImage
  src = ''
  naturalWidth = 640
  naturalHeight = 480
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  remove = vi.fn()
  constructor() {
    FakeImage.last = this
  }
}

describe('live sources', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reads the drone camera and asks for a new ticket when it drops', async () => {
    vi.stubGlobal('Image', FakeImage)
    const videoTicket = vi.fn().mockResolvedValueOnce({ url: '/a' }).mockResolvedValue({ url: '/b' })
    const append = vi.fn()
    let live = true
    const source = openDroneCamera({ videoTicket } as unknown as Api, 't', { siteId: 's', droneId: 'UAV-01', host: { append } as unknown as HTMLElement, isLive: () => live })
    await vi.advanceTimersByTimeAsync(0)
    expect(FakeImage.last.src).toBe('/a')
    expect(source.read()).toBeNull()
    FakeImage.last.onload?.()
    expect(source.read()).toMatchObject({ width: 640, height: 480 })
    live = false
    expect(source.read()).toBeNull()
    live = true
    FakeImage.last.onerror?.()
    expect(source.read()).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(FakeImage.last.src).toBe('/b')
    source.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(videoTicket).toHaveBeenCalledTimes(2)
    expect(FakeImage.last.remove).toHaveBeenCalled()
  })

  it('reads this computer\'s camera and switches it off afterwards', async () => {
    const track = { stop: vi.fn() }
    let frame = (): void => undefined
    const video = { videoWidth: 1280, videoHeight: 720, play: () => Promise.resolve(), requestVideoFrameCallback: (f: () => void) => (frame = f) }
    vi.stubGlobal('document', { createElement: () => video })
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } })
    const source = await openWebcam()
    expect(source.read()).toBeNull()
    frame()
    expect(source.read()).toMatchObject({ width: 1280, height: 720 })
    vi.advanceTimersByTime(3000)
    expect(source.read()).toBeNull()
    source.stop()
    expect(track.stop).toHaveBeenCalled()
  })

  it('says plainly when a camera or stream cannot be opened', async () => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => Promise.reject(new Error('NotAllowedError')) } })
    await expect(openWebcam()).rejects.toThrow('No camera could be opened')
    await expect(openWebRtc('http://gateway/whep', new AbortController().signal)).rejects.toThrow('could not be opened')
  })
})
