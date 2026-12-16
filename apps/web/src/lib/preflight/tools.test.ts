import { describe, expect, test } from 'vitest'
import { validateNewWall } from './limits'
import { emptyScene, smallFlat } from './test-scene'
import { INTERIOR_M, PERIMETER_M, TOOLS, toolForKey, wallThickness } from './tools'

describe('toolForKey', () => {
  test('maps the letters of the gate to their tool, either case', () => {
    expect(toolForKey('v')).toBe('select')
    expect(toolForKey('W')).toBe('wall')
    expect(toolForKey('r')).toBe('room')
  })

  test('is null for any other key', () => {
    for (const key of ['a', 'Enter', 'ArrowUp', ' ', 'Shift', '1']) {
      expect(toolForKey(key)).toBeNull()
    }
  })

  test('every tool has a label and one key, and the keys are all different', () => {
    const keys = TOOLS.map((t) => t.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(TOOLS.every((t) => t.label.length > 0 && t.key.length === 1)).toBe(true)
  })
})

describe('wallThickness', () => {
  test('is 0.20 for the first walls and for the ones on the outline', () => {
    expect(PERIMETER_M).toBe(0.2)
    expect(INTERIOR_M).toBe(0.1)
    expect(wallThickness(emptyScene, [0, 0], [4, 0])).toBe(0.2)
    expect(wallThickness(smallFlat, [0, 0], [8, 0])).toBe(0.2) // along the south side
    expect(wallThickness(smallFlat, [8, 4], [9, 4])).toBe(0.2) // sticks out of the flat
  })

  test('is 0.10 for a wall inside the outline', () => {
    expect(wallThickness(smallFlat, [2, 1], [2, 3])).toBe(0.1)
    expect(wallThickness(smallFlat, [1, 2], [7, 2])).toBe(0.1)
  })
})

describe('validateNewWall', () => {
  test('accepts a wall of 5 cm or more inside the plane', () => {
    expect(validateNewWall([0, 0], [0.05, 0])).toBeNull()
    expect(validateNewWall([-1000, 0], [1000, 0])).toBeNull()
  })

  test('refuses a shorter one and one that leaves the plane', () => {
    expect(validateNewWall([0, 0], [0.04, 0])).toMatch(/at least 0\.05/i)
    expect(validateNewWall([0, 0], [1001, 0])).toMatch(/1000/)
  })
})
