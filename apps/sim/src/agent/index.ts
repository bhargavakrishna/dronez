/**
 * One drone transmitting to the command-centre server: simulated flight, and either simulated
 * pictures or a real camera (AGENT_VIDEO=/dev/video0 | rtsp://... | file.mp4).
 */
import { z } from 'zod'
import { logger } from '../logger'
import { createFlight } from './flight'
import { connectUplink } from './uplink'
import { startVideo } from './video'

const envSchema = z.object({
  AGENT_SERVER_URL: z.string().regex(/^wss?:\/\//).default('ws://127.0.0.1:8790/ingest'),
  /** The default is the public development key; a real drone gets its own from `npm run provision`. */
  AGENT_DEVICE_KEY: z.string().default('dz_demo_key_for_local_development_only'),
  AGENT_VIDEO: z.string().optional(),
  AGENT_FPS: z.coerce.number().min(1).max(10).default(5),
  /** Wider pictures show smaller faces but need more bandwidth. The server analyses up to 1920. */
  AGENT_MAX_WIDTH: z.coerce.number().int().min(320).max(1920).default(1280),
  AGENT_HOME_LAT: z.coerce.number().min(-85).max(85).default(17.4474),
  AGENT_HOME_LON: z.coerce.number().min(-180).max(180).default(78.3762),
})

const TICK_MS = 50
const TELEMETRY_MS = 200

const env = envSchema.parse(process.env)
const flight = createFlight({ lat: env.AGENT_HOME_LAT, lon: env.AGENT_HOME_LON }, 42)
const uplink = connectUplink(env.AGENT_SERVER_URL, env.AGENT_DEVICE_KEY, (c) => flight.execute(c))

const timers = [
  setInterval(() => flight.step(TICK_MS / 1000), TICK_MS),
  setInterval(() => {
    uplink.send(flight.telemetry())
    // Simulated findings are not in a real picture, so they are only sent with simulated video.
    if (!env.AGENT_VIDEO) uplink.send(flight.detections())
  }, TELEMETRY_MS),
  ...(env.AGENT_VIDEO ? [] : [setInterval(() => uplink.sendFrame(flight.render()), 1000 / env.AGENT_FPS)]),
]
const stopVideo = env.AGENT_VIDEO ? startVideo(env.AGENT_VIDEO, env.AGENT_FPS, env.AGENT_MAX_WIDTH, uplink.sendFrame) : undefined
logger.info('Drone agent started', { server: env.AGENT_SERVER_URL, video: env.AGENT_VIDEO ? 'camera' : 'simulated' })

const stop = (): void => {
  timers.forEach(clearInterval)
  stopVideo?.()
  uplink.close()
  setTimeout(() => process.exit(0), 200)
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
