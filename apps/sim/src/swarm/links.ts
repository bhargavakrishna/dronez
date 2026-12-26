import type { CommLink } from '@dronez/contract'
import { distance, type Vec3 } from '../math/vector'

export interface LinkNode {
  readonly id: string
  readonly position: Vec3
}

/** A radio keeps at most this many neighbours; bounds links to O(n) instead of O(n²). */
export const MAX_LINKS_PER_NODE = 4

function candidateLinks(nodes: readonly LinkNode[], rangeM: number): readonly CommLink[] {
  const links: CommLink[] = []
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i] as LinkNode
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j] as LinkNode
      const d = distance(a.position, b.position)
      if (d < rangeM) links.push({ a: a.id, b: b.id, quality: Number((1 - d / rangeM).toFixed(3)) })
    }
  }
  return links
}

/**
 * Range-based radio model: quality falls linearly from 1 (co-located) to 0 (at max range).
 * Each node keeps its strongest links; a link survives if either end still has a free slot.
 */
export function computeLinks(
  nodes: readonly LinkNode[],
  rangeM: number,
  maxPerNode: number = MAX_LINKS_PER_NODE,
): readonly CommLink[] {
  const ranked = [...candidateLinks(nodes, rangeM)].sort((x, y) => y.quality - x.quality)
  const degree = new Map<string, number>()
  const count = (id: string): number => degree.get(id) ?? 0
  return ranked.filter((link) => {
    if (count(link.a) >= maxPerNode && count(link.b) >= maxPerNode) return false
    degree.set(link.a, count(link.a) + 1)
    degree.set(link.b, count(link.b) + 1)
    return true
  })
}

/** Ids of nodes that have at least one link. */
export function connectedIds(links: readonly CommLink[]): ReadonlySet<string> {
  return new Set(links.flatMap((l) => [l.a, l.b]))
}
