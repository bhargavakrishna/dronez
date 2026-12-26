import { EventEmitter } from 'node:events'
import { Redis } from 'ioredis'
import { logger } from '../logger'

/**
 * Moves live data between server nodes. The node a drone is connected to publishes; whichever
 * nodes have operators watching receive. Delivery is best effort: the next state follows in
 * under a second, and commands are acknowledged by the drone itself.
 */
export interface Bus {
  publish(channel: string, payload: Buffer | string): void
  subscribe(channel: string, onMessage: (payload: Buffer) => void): Promise<() => void>
  close(): Promise<void>
}

/** Channel names always start with the tenant, so no channel is shared between tenants. */
export const channels = {
  site: (tenantId: string, siteId: string) => `${tenantId}/site/${siteId}`,
  frames: (tenantId: string, droneId: string) => `${tenantId}/frames/${droneId}`,
  downlink: (tenantId: string, droneId: string) => `${tenantId}/downlink/${droneId}`,
} as const

function safely(channel: string, onMessage: (payload: Buffer) => void): (payload: Buffer) => void {
  return (payload) => {
    try {
      onMessage(payload)
    } catch (error) {
      logger.error('Bus handler failed', { channel, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export function createMemoryBus(): Bus {
  const emitter = new EventEmitter().setMaxListeners(0)
  return {
    publish: (channel, payload) => void emitter.emit(channel, Buffer.from(payload)),
    async subscribe(channel, onMessage) {
      const handler = safely(channel, onMessage)
      emitter.on(channel, handler)
      return () => void emitter.off(channel, handler)
    },
    close: async () => void emitter.removeAllListeners(),
  }
}

export async function createRedisBus(url: string): Promise<Bus> {
  const make = (): Redis => new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false })
  // The subscriber re-subscribes by itself after a reconnect.
  const publisher = make()
  const subscriber = make()
  ;[publisher, subscriber].forEach((r) => r.on('error', (e: Error) => logger.warn('Redis error', { error: e.message })))
  await Promise.all([publisher.connect(), subscriber.connect()])
  const handlers = new Map<string, Set<(payload: Buffer) => void>>()
  subscriber.on('messageBuffer', (channel: Buffer, payload: Buffer) =>
    handlers.get(channel.toString())?.forEach((h) => h(payload)),
  )
  return {
    publish(channel, payload) {
      publisher.publish(channel, payload).catch((e: Error) => logger.warn('Bus publish failed', { error: e.message }))
    },
    async subscribe(channel, onMessage) {
      const handler = safely(channel, onMessage)
      const set = handlers.get(channel) ?? new Set()
      handlers.set(channel, set.add(handler))
      const unsubscribe = (): void => {
        set.delete(handler)
        if (set.size > 0 || handlers.get(channel) !== set) return
        handlers.delete(channel)
        subscriber.unsubscribe(channel).catch(() => undefined)
      }
      try {
        await subscriber.subscribe(channel)
      } catch (error) {
        unsubscribe()
        throw error
      }
      return unsubscribe
    },
    close: async () => {
      publisher.disconnect()
      subscriber.disconnect()
    },
  }
}
