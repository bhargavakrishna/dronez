import { afterEach, describe, expect, it, vi } from 'vitest'
import { startWhep } from './whep'

class FakePeer {
  static last: FakePeer | null = null
  iceGatheringState = 'complete'
  localDescription: { sdp: string } | null = null
  remote: unknown = null
  closed = false
  ontrack: ((e: { streams: unknown[]; track: unknown }) => void) | null = null
  constructor() {
    FakePeer.last = this
  }
  addTransceiver() {}
  addEventListener() {}
  removeEventListener() {}
  async createOffer() {
    return { type: 'offer', sdp: 'v=0 offer' }
  }
  async setLocalDescription(d: { sdp: string }) {
    this.localDescription = d
  }
  async setRemoteDescription(d: unknown) {
    this.remote = d
  }
  close() {
    this.closed = true
  }
}

describe('startWhep', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts the offer, applies the answer, and deletes the resource on stop', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePeer)
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response('v=0 answer', { status: 201, headers: { Location: '/res/1' } })
        : new Response(null, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const session = await startWhep('http://gw:8889/uav/whep', () => undefined)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: 'v=0 offer' })
    expect(FakePeer.last?.remote).toEqual({ type: 'answer', sdp: 'v=0 answer' })
    session.stop()
    expect(FakePeer.last?.closed).toBe(true)
    expect(fetchMock.mock.calls[1]).toEqual(['http://gw:8889/res/1', { method: 'DELETE' }])
  })

  it('closes the peer and rejects when the endpoint refuses', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePeer)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    )
    await expect(startWhep('http://gw/x', () => undefined)).rejects.toThrow(/404/)
    expect(FakePeer.last?.closed).toBe(true)
  })
})
