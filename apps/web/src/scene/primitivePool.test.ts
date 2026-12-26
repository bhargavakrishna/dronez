import { describe, expect, it } from 'vitest'
import { createPrimitivePool } from './primitivePool'

interface Item {
  readonly id: number
  kind: string
  value: number
}

const setup = () => {
  const removed: number[] = []
  let nextId = 0
  const pool = createPrimitivePool<Item, { kind: string; value: number }>({
    create: (spec) => ({ id: nextId++, ...spec }),
    update: (item, spec) => {
      if (item.kind !== spec.kind) return false
      item.value = spec.value
      return true
    },
    remove: (item) => removed.push(item.id),
  })
  return { pool, removed }
}

describe('createPrimitivePool', () => {
  it('reuses items across frames and updates them in place', () => {
    const { pool, removed } = setup()
    pool.upsert('a', { kind: 'line', value: 1 })
    pool.sweep()
    pool.upsert('a', { kind: 'line', value: 2 })
    pool.sweep()
    expect(removed).toEqual([])
  })

  it('recreates an item when the adapter cannot update it', () => {
    const { pool, removed } = setup()
    pool.upsert('a', { kind: 'line', value: 1 })
    pool.upsert('a', { kind: 'dash', value: 1 })
    expect(removed).toEqual([0])
  })

  it('removes items not touched since the last sweep', () => {
    const { pool, removed } = setup()
    pool.upsert('a', { kind: 'line', value: 1 })
    pool.upsert('b', { kind: 'line', value: 1 })
    pool.sweep()
    pool.upsert('b', { kind: 'line', value: 1 })
    pool.sweep()
    expect(removed).toEqual([0])
  })

  it('clears everything', () => {
    const { pool, removed } = setup()
    pool.upsert('a', { kind: 'line', value: 1 })
    pool.upsert('b', { kind: 'line', value: 1 })
    pool.clear()
    expect(removed.sort()).toEqual([0, 1])
  })
})
