/**
 * Keyed pool for Cesium primitives. Each frame, callers `upsert` what should be visible;
 * `sweep` then removes anything not touched this frame. Primitives persist between frames,
 * so nothing is rebuilt (and no shared GPU resource is destroyed) at the 10 Hz snapshot rate.
 */
export interface PrimitivePool<Spec> {
  upsert(key: string, spec: Spec): void
  sweep(): void
  clear(): void
}

export interface PoolAdapter<Item, Spec> {
  create(spec: Spec): Item
  /** Applies `spec` in place; return false when the item must be recreated instead. */
  update(item: Item, spec: Spec): boolean
  remove(item: Item): void
}

export function createPrimitivePool<Item, Spec>(adapter: PoolAdapter<Item, Spec>): PrimitivePool<Spec> {
  const live = new Map<string, Item>()
  let touched = new Set<string>()

  return {
    upsert(key, spec) {
      touched.add(key)
      const existing = live.get(key)
      if (existing && adapter.update(existing, spec)) return
      if (existing) adapter.remove(existing)
      live.set(key, adapter.create(spec))
    },
    sweep() {
      live.forEach((item, key) => {
        if (touched.has(key)) return
        adapter.remove(item)
        live.delete(key)
      })
      touched = new Set()
    },
    clear() {
      live.forEach((item) => adapter.remove(item))
      live.clear()
      touched = new Set()
    },
  }
}
