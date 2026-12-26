import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { loadConfig, openDatabase } from './config'
import { createFaceEngine } from './faces/engine'
import { FACE_MODELS, modelsDir } from './faces/models'
import { createMemoryBus, createRedisBus } from './live/bus'
import { logger } from './logger'
import { DEMO_TENANTS, seedDemo } from './provision/demo'
import { startServer } from './server'

async function loadFaceEngine() {
  const files = Object.values(FACE_MODELS).map((m) => join(modelsDir(), m.file))
  const present = await Promise.all(files.map((f) => access(f).then(() => true, () => false)))
  if (present.every(Boolean)) return createFaceEngine(modelsDir())
  logger.warn('Face recognition is off: models not installed. Run: npm run models -w @dronez/server')
  return null
}

async function main(): Promise<void> {
  const config = loadConfig(process.env)
  const db = await openDatabase(config)
  if (!config.database) {
    await seedDemo(db)
    logger.warn('Development mode: embedded database with demo accounts', { organisations: DEMO_TENANTS.map((t) => t.id) })
  }
  if (!config.redisUrl) logger.warn('No REDIS_URL: run only one server process')
  if (!config.openRouter) logger.warn('No OPENROUTER_API_KEY: picture assessment is off, matching still works')
  const bus = config.redisUrl ? await createRedisBus(config.redisUrl) : createMemoryBus()
  const server = await startServer(config, db, bus, await loadFaceEngine())
  logger.info('Command-centre server listening', { url: `http://${config.host}:${server.port}` })

  const shutdown = (): void =>
    void server
      .close()
      .then(() => Promise.all([bus.close(), db.close()]))
      .then(() => process.exit(0), () => process.exit(1))
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

main().catch((error: unknown) => {
  logger.error('Server failed to start', { error: error instanceof Error ? error.message : String(error) })
  process.exit(1)
})
