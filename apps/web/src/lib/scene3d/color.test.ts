import { describe, expect, test } from 'vitest'
import { linearColor } from './color'

describe('linearColor', () => {
  test('maps white and black to themselves', () => {
    expect(linearColor('#FFFFFF')).toEqual([1, 1, 1])
    expect(linearColor('#000000')).toEqual([0, 0, 0])
  })

  test('converts sRGB to linear, not just to 0..1', () => {
    const [r, g, b] = linearColor('#808080')
    for (const c of [r, g, b]) expect(c).toBeCloseTo(0.2158, 3)
  })

  test('keeps the channels apart', () => {
    const [r, g, b] = linearColor('#FF8000')
    expect(r).toBeCloseTo(1, 5)
    expect(g).toBeCloseTo(0.2158, 3)
    expect(b).toBe(0)
  })
})
