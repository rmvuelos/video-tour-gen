import { describe, expect, test } from 'vitest'
import type { Point } from '../scene/schema'
import { defaultTourStart, pointInPolygon } from './tour-start'

const room = (polygon: Point[]) => ({ polygon })
const square: Point[] = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
]

describe('pointInPolygon', () => {
  test('inside, outside and on the boundary (1 mm of tolerance, as the backend)', () => {
    expect(pointInPolygon([2, 2], square)).toBe(true)
    expect(pointInPolygon([5, 2], square)).toBe(false)
    expect(pointInPolygon([4, 2], square)).toBe(true)
    expect(pointInPolygon([4.0005, 2], square)).toBe(true)
    expect(pointInPolygon([4.01, 2], square)).toBe(false)
  })
})

describe('defaultTourStart', () => {
  test('is the centroid of the largest room', () => {
    const small = room([
      [10, 10],
      [11, 10],
      [11, 11],
      [10, 11],
    ])
    expect(defaultTourStart([small, room(square)])).toEqual([2, 2])
  })

  test('is null without rooms', () => {
    expect(defaultTourStart([])).toBeNull()
  })

  test('stays inside a room whose centroid is outside (an L)', () => {
    const l: Point[] = [
      [0, 0],
      [10, 0],
      [10, 1],
      [1, 1],
      [1, 10],
      [0, 10],
    ]
    const point = defaultTourStart([room(l)])!
    expect(pointInPolygon(point, l)).toBe(true)
  })

  test('stays inside a U shape too', () => {
    const u: Point[] = [
      [0, 0],
      [9, 0],
      [9, 9],
      [6, 9],
      [6, 2],
      [3, 2],
      [3, 9],
      [0, 9],
    ]
    expect(pointInPolygon(defaultTourStart([room(u)])!, u)).toBe(true)
  })

  test('ignores degenerate rooms', () => {
    expect(
      defaultTourStart([
        room([
          [0, 0],
          [1, 1],
          [2, 2],
        ]),
        room(square),
      ]),
    ).toEqual([2, 2])
  })
})
