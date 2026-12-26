import { describe, expect, it } from 'vitest'
import { createRedisBus } from './live/bus'
import { until } from './testing/harness'

/** Set TEST_REDIS_URL to a throwaway Redis to run this. */
const url = process.env.TEST_REDIS_URL

describe.runIf(url)('Redis bus', () => {
  it('carries bytes unchanged between nodes, only to subscribers, until they leave', async () => {
    const [a, b] = await Promise.all([createRedisBus(url!), createRedisBus(url!)])
    const got: Buffer[] = []
    const others: Buffer[] = []
    const leave = await b.subscribe('t1/frames/UAV-01', (p) => got.push(p))
    await b.subscribe('t2/frames/UAV-01', (p) => others.push(p))
    const jpeg = Buffer.from([0xff, 0xd8, 0x00, 0x80, 0xff, 0xd9])
    a.publish('t1/frames/UAV-01', jpeg)
    await until(() => got.length === 1, 'the message')
    expect(got[0]).toEqual(jpeg)
    leave()
    await new Promise((r) => setTimeout(r, 100))
    a.publish('t1/frames/UAV-01', jpeg)
    a.publish('t2/frames/UAV-01', jpeg)
    await until(() => others.length === 1, 'the other channel')
    expect(got).toHaveLength(1)
    await Promise.all([a.close(), b.close()])
  })
})
