export interface TokenBucket {
  tryRemove(): boolean
}

/**
 * Classic token bucket: `capacity` burst, refilled continuously at `refillPerS`.
 * Uses a monotonic clock by default so wall-clock adjustments cannot skew the refill.
 */
export function createTokenBucket(
  capacity: number,
  refillPerS: number,
  now: () => number = () => performance.now(),
): TokenBucket {
  let tokens = capacity
  let last = now()
  return {
    tryRemove() {
      const t = now()
      tokens = Math.min(capacity, tokens + ((t - last) / 1000) * refillPerS)
      last = t
      if (tokens < 1) return false
      tokens -= 1
      return true
    },
  }
}

const MAX_TRACKED_KEYS = 10_000

/** One bucket per key (an address, an account). Forgets everything rather than growing without limit. */
export function createKeyedLimiter(capacity: number, refillPerS: number): (key: string) => boolean {
  const buckets = new Map<string, TokenBucket>()
  return (key) => {
    if (buckets.size > MAX_TRACKED_KEYS) buckets.clear()
    const bucket = buckets.get(key) ?? createTokenBucket(capacity, refillPerS)
    buckets.set(key, bucket)
    return bucket.tryRemove()
  }
}
