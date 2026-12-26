import type { AddressInfo } from 'node:net'
import { deviceMessageSchema } from '@dronez/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import { createFlight } from './flight'
import { connectUplink } from './uplink'
import { createJpegSplitter, inputArgs } from './video'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((c) => c()))

describe('flight', () => {
  const run = (f: ReturnType<typeof createFlight>, seconds: number) => Array.from({ length: seconds * 5 }).forEach(() => f.step(0.2))
  it('reports valid messages and JPEG pictures', () => {
    const f = createFlight({ lat: 12.97, lon: 77.59 }, 1)
    run(f, 20)
    expect(deviceMessageSchema.safeParse(f.telemetry()).error).toBeUndefined()
    expect(deviceMessageSchema.safeParse(f.detections()).error).toBeUndefined()
    expect([...f.render().subarray(0, 2)]).toEqual([0xff, 0xd8])
  })
  it('flies home, refuses to turn back on the way, and takes off again once landed', () => {
    const f = createFlight({ lat: 12.97, lon: 77.59 }, 1)
    const move = { type: 'move_to', position: { lat: 12.971, lon: 77.59, alt: 40 } } as const
    const role = () => (f.telemetry() as { role: string }).role
    run(f, 5)
    expect(f.execute({ type: 'return_to_base', droneId: 'UAV-01' })).toBeNull()
    expect(f.execute(move)).toMatch(/returning to base/)
    run(f, 60)
    expect(role()).toBe('reserve')
    expect(f.execute({ type: 'return_to_base', droneId: 'UAV-01' })).toBeNull()
    expect(f.execute(move)).toBeNull()
    expect(role()).toBe('active')
  })
})

describe('video input', () => {
  it('cuts the byte stream into pictures wherever the chunks fall', () => {
    const frames: Buffer[] = []
    const push = createJpegSplitter((f) => frames.push(f))
    const jpeg = (n: number) => Buffer.from([0xff, 0xd8, n, n, 0xff, 0xd9])
    const all = Buffer.concat([jpeg(1), jpeg(2)])
    for (const byte of all) push(Buffer.from([byte]))
    expect(frames).toEqual([jpeg(1), jpeg(2)])
  })
  it('picks ffmpeg input options by source', () => {
    expect(inputArgs('/dev/video0')).toContain('v4l2')
    expect(inputArgs('rtsp://cam/1')).toContain('tcp')
    expect(inputArgs('clip.mp4')).toContain('-stream_loop')
  })
})

describe('uplink', () => {
  it('reconnects, runs commands, refuses late ones and answers each', async () => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    cleanups.push(() => server.close())
    const answers: { id: string; error: string | null }[] = []
    let connections = 0
    server.on('connection', (ws, req) => {
      connections += 1
      if (connections === 1) return ws.terminate()
      expect(req.headers.authorization).toBe('Bearer dz_key')
      ws.on('message', (d) => answers.push(JSON.parse(d.toString())))
      const command = { type: 'set_formation', formation: 'v' }
      ws.send(JSON.stringify({ type: 'command', id: 'ok', expiresAt: Date.now() + 5000, command }))
      ws.send(JSON.stringify({ type: 'command', id: 'late', expiresAt: Date.now() - 1, command }))
      ws.send('junk')
    })
    await new Promise((r) => server.once('listening', r))
    const execute = vi.fn(() => null)
    const uplink = connectUplink(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`, 'dz_key', execute)
    cleanups.push(uplink.close)
    await vi.waitFor(() => expect(answers).toHaveLength(2), 5000)
    expect(answers).toMatchObject([{ id: 'ok', error: null }, { id: 'late', error: 'command arrived too late' }])
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it("judges lateness by the server's clock when its own is wrong", async () => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    cleanups.push(() => server.close())
    const answers: { id: string; error: string | null }[] = []
    // This drone's clock is an hour behind the server's.
    const serverNow = (): number => Date.now() + 3_600_000
    server.on('connection', (ws) => {
      ws.on('message', (d) => answers.push(JSON.parse(d.toString())))
      const send = (m: object): void => ws.send(JSON.stringify(m))
      const command = { type: 'return_to_base', droneId: 'UAV-01' }
      send({ type: 'hello', droneId: 'UAV-01', siteId: 's', epoch: 1, serverTime: serverNow() })
      send({ type: 'command', id: 'fresh', expiresAt: serverNow() + 3000, command })
      send({ type: 'command', id: 'stale', expiresAt: serverNow() - 1000, command })
    })
    await new Promise((r) => server.once('listening', r))
    const uplink = connectUplink(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`, 'dz_key', () => null)
    cleanups.push(uplink.close)
    await vi.waitFor(() => expect(answers).toHaveLength(2), 5000)
    expect(answers).toMatchObject([{ id: 'fresh', error: null }, { id: 'stale', error: 'command arrived too late' }])
  })
})
