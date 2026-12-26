import { createOperatorDirectory } from './auth/operators'
import { createSessionStore } from './auth/sessions'
import { EXAMPLE_OPERATORS_FILE, loadConfig } from './config'
import { logger } from './logger'
import { loadMediaLibrary } from './media/library'
import { startServer } from './server/server'
import { createSiteRegistry } from './sites/registry'

async function main(): Promise<void> {
  const config = loadConfig(process.env)
  if (config.operatorsSource === EXAMPLE_OPERATORS_FILE) {
    logger.warn('Using demo operator accounts from operators.example.json: set SIM_OPERATORS_FILE for real use')
  }
  const media = loadMediaLibrary(config.mediaDir)
  if (media.missing.length > 0) logger.warn('Media clips listed but not downloaded', { missing: media.missing })
  const registry = createSiteRegistry(config.sites, config.siteTemplate, config.seed)
  const server = await startServer(
    {
      registry,
      operators: createOperatorDirectory(config.operators),
      sessions: createSessionStore(config.sessionTtlMs),
      media: media.clips,
    },
    config.server,
  )
  logger.info('Swarm server listening', {
    api: `http://${config.server.host}:${server.port}/api`,
    ws: `ws://${config.server.host}:${server.port}/ws`,
    sites: config.sites.map((s) => `${s.id} (${s.mission.label})`),
    operators: config.operators.length,
    mediaClips: media.clips.map((c) => c.id),
    allowedOrigins: config.server.allowedOrigins,
  })

  const shutdown = (signal: string): void => {
    logger.info('Shutting down', { signal })
    server.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  }
  process.once('SIGINT', () => shutdown('SIGINT'))
  process.once('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((error: unknown) => {
  logger.error('Simulator failed to start', { error: error instanceof Error ? error.message : String(error) })
  process.exit(1)
})
