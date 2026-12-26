/** Returns a float in [0, 1). Injected everywhere randomness is used so tests are deterministic. */
export type Rng = () => number

/** Mulberry32: tiny, fast, seedable PRNG. Not for cryptography. */
export function createRng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

export const randomBetween = (rng: Rng, min: number, max: number): number => min + rng() * (max - min)
