/**
 * Minimal WHEP (WebRTC-HTTP Egress Protocol) player: one POST with our SDP offer, the answer
 * comes back, media flows peer-to-peer. Works with MediaMTX, Janus, Cloudflare Stream, etc.,
 * which is how RTSP/SRT drone cameras usually reach a browser with sub-second latency.
 */
const ICE_GATHER_TIMEOUT_MS = 2000

function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = (): void => {
      if (pc.iceGatheringState === 'complete') done()
    }
    pc.addEventListener('icegatheringstatechange', check)
    setTimeout(done, ICE_GATHER_TIMEOUT_MS)
  })
}

export interface WhepSession {
  stop(): void
}

export async function startWhep(url: string, onStream: (stream: MediaStream) => void, signal?: AbortSignal): Promise<WhepSession> {
  const pc = new RTCPeerConnection()
  let resource: string | null = null
  const stop = (): void => {
    pc.close()
    if (resource) void fetch(resource, { method: 'DELETE' }).catch(() => undefined)
  }
  try {
    pc.addTransceiver('video', { direction: 'recvonly' })
    pc.addTransceiver('audio', { direction: 'recvonly' })
    pc.ontrack = (e) => onStream(e.streams[0] ?? new MediaStream([e.track]))
    await pc.setLocalDescription(await pc.createOffer())
    await iceGathered(pc)
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: pc.localDescription?.sdp ?? '',
      ...(signal ? { signal } : {}),
    })
    if (!res.ok) throw new Error(`WHEP endpoint answered ${res.status}`)
    const location = res.headers.get('Location')
    resource = location ? new URL(location, url).toString() : null
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() })
    return { stop }
  } catch (error) {
    stop()
    throw error
  }
}
