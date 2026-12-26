import { describe, expect, it } from 'vitest'
import { clampGimbal, GIMBAL_PRESETS, gimbalLabel, sameGimbal } from './gimbal'

describe('gimbal helpers', () => {
  it('describes camera poses in plain language', () => {
    expect(gimbalLabel({ pitchDeg: 90, yawOffsetDeg: 0 })).toBe('Straight down')
    expect(gimbalLabel({ pitchDeg: 35, yawOffsetDeg: 0 })).toBe('35° down · ahead')
    expect(gimbalLabel({ pitchDeg: 30, yawOffsetDeg: -90 })).toBe('30° down · 90° left')
    expect(gimbalLabel({ pitchDeg: 20, yawOffsetDeg: 180 })).toBe('20° down · behind')
    expect(gimbalLabel({ pitchDeg: 90, yawOffsetDeg: 45 })).toBe('Straight down · turned 45° right')
  })

  it('clamps drafts to what the server accepts', () => {
    expect(clampGimbal({ pitchDeg: 2, yawOffsetDeg: 400 })).toEqual({ pitchDeg: 10, yawOffsetDeg: 180 })
    expect(clampGimbal({ pitchDeg: 44.6, yawOffsetDeg: -12.2 })).toEqual({ pitchDeg: 45, yawOffsetDeg: -12 })
  })

  it('has presets that are all valid and distinct', () => {
    GIMBAL_PRESETS.forEach((p) => expect(clampGimbal(p.gimbal)).toEqual(p.gimbal))
    const unique = GIMBAL_PRESETS.filter(
      (p, i) => GIMBAL_PRESETS.findIndex((q) => sameGimbal(p.gimbal, q.gimbal)) === i,
    )
    expect(unique).toHaveLength(GIMBAL_PRESETS.length)
  })
})
