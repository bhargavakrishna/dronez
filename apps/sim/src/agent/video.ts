import { spawn } from 'node:child_process'
import { logger } from '../logger'

const SOI = Buffer.from([0xff, 0xd8])
const EOI = Buffer.from([0xff, 0xd9])
const MAX_PENDING_BYTES = 8 * 1024 * 1024

/** Splits ffmpeg's back-to-back JPEG output into single images. */
export function createJpegSplitter(onFrame: (jpeg: Buffer) => void): (chunk: Buffer) => void {
  let pending = Buffer.alloc(0)
  return (chunk) => {
    pending = Buffer.concat([pending, chunk])
    for (;;) {
      const start = pending.indexOf(SOI)
      const end = start < 0 ? -1 : pending.indexOf(EOI, start + 2)
      if (end < 0) break
      onFrame(Buffer.from(pending.subarray(start, end + 2)))
      pending = pending.subarray(end + 2)
    }
    if (pending.length > MAX_PENDING_BYTES) pending = Buffer.alloc(0)
  }
}

/** Webcam (/dev/video0), RTSP camera, or a file played on a loop. */
export function inputArgs(source: string): readonly string[] {
  if (source.startsWith('/dev/video')) return ['-f', 'v4l2', '-i', source]
  if (/^rtsps?:\/\//.test(source)) return ['-rtsp_transport', 'tcp', '-i', source]
  return ['-stream_loop', '-1', '-re', '-i', source]
}

const RESTART_MS = 3000
/** A camera can hang without closing the connection; ffmpeg would then wait for ever. */
const STALL_MS = 10_000

/** Real frames through ffmpeg, restarted if the camera drops. Returns a stop function. */
export function startVideo(source: string, fps: number, maxWidth: number, onFrame: (jpeg: Buffer) => void): () => void {
  let stopped = false
  let child: ReturnType<typeof spawn> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const start = (): void => {
    const args = ['-hide_banner', '-loglevel', 'error', ...inputArgs(source), '-an',
      '-vf', `fps=${fps},scale='min(${maxWidth},iw)':-2`, '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1']
    const ffmpeg = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    child = ffmpeg
    let stall = setTimeout(() => ffmpeg.kill('SIGKILL'), STALL_MS)
    const split = createJpegSplitter((jpeg) => {
      clearTimeout(stall)
      stall = setTimeout(() => ffmpeg.kill('SIGKILL'), STALL_MS)
      onFrame(jpeg)
    })
    child.stdout?.on('data', split)
    child.stderr?.on('data', (d: Buffer) => logger.warn('ffmpeg', { message: d.toString().trim().slice(0, 300) }))
    child.on('error', (e) => logger.error('Cannot run ffmpeg: is it installed?', { error: e.message }))
    child.on('close', () => {
      clearTimeout(stall)
      if (!stopped) timer = setTimeout(start, RESTART_MS)
    })
  }
  start()
  return () => {
    stopped = true
    clearTimeout(timer)
    child?.kill()
  }
}
