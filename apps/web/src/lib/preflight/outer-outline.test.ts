import { describe, expect, test } from 'vitest'
import { emptyScene, smallFlat } from './test-scene'
import { outerOutline, scaleForBuiltArea } from './outer-outline'

describe('outerOutline', () => {
  test('is the 24 m round the small flat, with the 0.2 m walls on it (half is 0.1)', () => {
    const { perimeterM, halfThicknessM } = outerOutline(smallFlat)
    expect(perimeterM).toBeCloseTo(24)
    expect(halfThicknessM).toBeCloseTo(0.1) // the 0.1 m partitions are not on the outline
  })

  test('with no rooms there is nothing round', () => {
    expect(outerOutline(emptyScene)).toEqual({ perimeterM: 0, halfThicknessM: 0 })
  })

  test('a room with no wall along it has no thickness to add', () => {
    const level = smallFlat.levels[0]!
    const bare = { ...smallFlat, levels: [{ ...level, walls: [] }] }
    expect(outerOutline(bare).halfThicknessM).toBe(0)
  })
})

describe('scaleForBuiltArea', () => {
  test('with no thickness it is the square root of the ratio', () => {
    expect(scaleForBuiltArea(32, { perimeterM: 24, halfThicknessM: 0 }, 50)).toBeCloseTo(
      Math.sqrt(50 / 32),
    )
  })

  test('the outer area it gives is the one declared', () => {
    const outline = { perimeterM: 24, halfThicknessM: 0.1 }
    const k = scaleForBuiltArea(32, outline, 40)!
    expect(32 * k * k + k * 24 * 0.1 + 4 * 0.01).toBeCloseTo(40)
  })

  test('is null when no scale can do it', () => {
    expect(scaleForBuiltArea(32, { perimeterM: 24, halfThicknessM: 3 }, 1)).toBeNull()
  })
})
