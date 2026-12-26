import type { Api } from './api'
import type { LivePicture } from './liveFrames'
import { startWhep } from './whep'

export interface LiveSource {
  read(): LivePicture | null
  stop(): void
}

const RETRY_MS = 1000
const OPEN_TIMEOUT_MS = 10_000
/** After this a picture counts as frozen: the same one again and again must not look like several sightings. */
const FROZEN_AFTER_MS = 2000

export interface DroneCamera {
  readonly siteId: string
  readonly droneId: string
  /** Part of the page, for the picture to live in. */
  readonly host: HTMLElement
  /** Whether the server is getting pictures from the drone now. */
  readonly isLive: () => boolean
}

/** The drone's camera as the server relays it. Asks for a new ticket whenever the stream drops. */
export function openDroneCamera(api: Api, token: string, { siteId, droneId, host, isLive }: DroneCamera): LiveSource {
  const image = new Image()
  let stopped = false
  let showing = false
  let retry: ReturnType<typeof setTimeout> | undefined
  const again = (): void => {
    showing = false
    if (!stopped) retry = setTimeout(connect, RETRY_MS)
  }
  const connect = (): void => {
    api.videoTicket(token, siteId, droneId).then((t) => !stopped && (image.src = t.url), again)
  }
  image.onload = () => (showing = true)
  image.onerror = again
  // Browsers only keep a camera picture moving while it is part of the page.
  host.append(image)
  connect()
  return {
    read: () => (showing && isLive() && image.naturalWidth > 0 ? { image, width: image.naturalWidth, height: image.naturalHeight } : null),
    stop() {
      stopped = true
      clearTimeout(retry)
      image.onerror = null
      image.src = ''
      image.remove()
    },
  }
}

function fromStream(stream: MediaStream, close: () => void): LiveSource {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  void video.play().catch(() => undefined)
  let lastFrameAt = -Infinity
  const onFrame = (): void => {
    lastFrameAt = Date.now()
    video.requestVideoFrameCallback(onFrame)
  }
  video.requestVideoFrameCallback(onFrame)
  const moving = (): boolean => Date.now() - lastFrameAt < FROZEN_AFTER_MS
  return {
    read: () => (moving() && video.videoWidth > 0 ? { image: video, width: video.videoWidth, height: video.videoHeight } : null),
    stop() {
      video.srcObject = null
      stream.getTracks().forEach((t) => t.stop())
      close()
    },
  }
}

export async function openWebcam(): Promise<LiveSource> {
  try {
    return fromStream(await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } }), () => undefined)
  } catch {
    throw new Error('No camera could be opened. Check that one is connected and that this page may use it.')
  }
}

/** Any camera published as WebRTC (WHEP), for example an RTSP camera through MediaMTX. */
export function openWebRtc(url: string, signal: AbortSignal): Promise<LiveSource> {
  return new Promise((resolve, reject) => {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(OPEN_TIMEOUT_MS)])
    let opened = false
    const session = startWhep(
      url,
      (stream) => {
        if (opened || limit.aborted) return // Sound and picture are announced separately.
        opened = true
        resolve(fromStream(stream, () => void session.then((s) => s.stop())))
      },
      limit,
    )
    const fail = (): void => {
      if (opened) return
      session.then((s) => s.stop(), () => undefined)
      reject(new Error('That stream could not be opened. Check the address.'))
    }
    limit.addEventListener('abort', fail)
    session.catch(fail)
  })
}
