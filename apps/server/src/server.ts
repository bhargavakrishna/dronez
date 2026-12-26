import type { AddressInfo } from 'node:net'
import { createAuth } from './auth/sessions'
import type { ServerConfig } from './config'
import type { Db } from './db/db'
import { createIngest } from './drones/ingest'
import type { FaceEngine } from './faces/engine'
import { createAssessor } from './faces/openrouter'
import { createFaceService } from './faces/service'
import { createApp } from './http/app'
import type { Bus } from './live/bus'
import { createGateway } from './live/gateway'
import { createHubs } from './live/hub'
import { createHandshakeGuard, refuse } from './live/upgrade'
import { logger } from './logger'
import { startRetention } from './tenancy/retention'

export interface RunningServer {
  readonly port: number
  close(): Promise<void>
}

/** Wires one node. Run as many as needed against the same Postgres and Redis. */
export async function startServer(config: ServerConfig, db: Db, bus: Bus, engine: FaceEngine | null): Promise<RunningServer> {
  const auth = createAuth(db, config.sessionTtlMs)
  const assess = config.openRouter ? createAssessor(config.openRouter) : null
  const faces = engine ? createFaceService(db, bus, engine, config.faces, assess) : null
  const ingest = createIngest(db, bus, faces)
  const gateway = createGateway(db, bus, auth, createHubs(db, bus), config.allowedOrigins)
  const app = await createApp({ db, bus, auth, engine, allowedOrigins: config.allowedOrigins, proxyHops: config.proxyHops })
  const guard = createHandshakeGuard(config.proxyHops)

  app.server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const handled = guard(req, socket, async (url) => {
      if (url.pathname === '/ingest') return ingest.upgrade(req, socket, head)
      if (url.pathname === '/ws') return gateway.upgrade(req, socket, head, url)
      refuse(socket, 404)
    })
    handled.catch((error: unknown) => {
      logger.error('Connection failed', { error: error instanceof Error ? error.message : String(error) })
      refuse(socket, 503)
    })
  })
  await app.listen({ host: config.host, port: config.port })
  const stopRetention = startRetention(db)
  return {
    port: (app.server.address() as AddressInfo).port,
    async close() {
      stopRetention()
      ingest.close()
      gateway.close()
      await app.close()
    },
  }
}
