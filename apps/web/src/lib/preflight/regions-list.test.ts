import { describe, expect, test } from 'vitest'
import { polygonArea } from '../scene/geometry'
import type { Point } from '../scene/schema'
import { emptyScene, smallFlat } from './test-scene'
import { enclosedSpaces, existingRoomAt, selfIntersects } from './regions'

describe('enclosedSpaces', () => {
  test('lists every closed loop of the walls that has no room yet', () => {
    // the small flat has three rooms, and they cover every loop
    expect(enclosedSpaces(smallFlat)).toEqual([])
    const bare = {
      ...smallFlat,
      levels: [{ ...smallFlat.levels[0]!, rooms: [] }],
      photos: [],
    }
    const spaces = enclosedSpaces(bare)
    expect(spaces.map((s) => Math.round(polygonArea(s))).sort((a, b) => a - b)).toEqual([5, 7, 20])
  })

  test('skips the loops that already are a room, and no walls means no spaces', () => {
    const oneRoom = {
      ...smallFlat,
      levels: [{ ...smallFlat.levels[0]!, rooms: smallFlat.levels[0]!.rooms.slice(0, 1) }],
      photos: [],
    }
    expect(enclosedSpaces(oneRoom)).toHaveLength(2)
    expect(enclosedSpaces(emptyScene)).toEqual([])
  })
})

describe('existingRoomAt', () => {
  const room = smallFlat.levels[0]!.rooms[0]!
  test('finds the room that is the same space, even with other vertices', () => {
    expect(existingRoomAt(smallFlat, room.polygon)?.id).toBe(room.id)
    expect(existingRoomAt(smallFlat, [...room.polygon].reverse())?.id).toBe(room.id)
  })

  test('is null for a different space', () => {
    const square: Point[] = [
      [20, 20],
      [22, 20],
      [22, 22],
      [20, 22],
    ]
    expect(existingRoomAt(smallFlat, square)).toBeNull()
  })
})

describe('selfIntersects', () => {
  const bow: Point[] = [
    [0, 0],
    [2, 2],
    [2, 0],
    [0, 2],
  ]
  const square: Point[] = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ]
  test('is true for a bow tie and false for a plain polygon', () => {
    expect(selfIntersects(bow)).toBe(true)
    expect(selfIntersects(square)).toBe(false)
  })

  test('an L shape and a triangle are fine', () => {
    expect(
      selfIntersects([
        [0, 0],
        [4, 0],
        [4, 2],
        [2, 2],
        [2, 4],
        [0, 4],
      ]),
    ).toBe(false)
    expect(
      selfIntersects([
        [0, 0],
        [3, 0],
        [0, 3],
      ]),
    ).toBe(false)
  })

  test('a vertex touching another edge counts', () => {
    expect(
      selfIntersects([
        [0, 0],
        [4, 0],
        [4, 4],
        [2, 0],
        [0, 4],
      ]),
    ).toBe(true)
  })
})

describe('selfIntersects with edges on the same line', () => {
  test('a U shape has two edges on one line that never meet', () => {
    expect(
      selfIntersects([
        [0, 0],
        [1, 0],
        [1, 1],
        [2, 1],
        [2, 0],
        [3, 0],
        [3, 2],
        [0, 2],
      ]),
    ).toBe(false)
  })

  test('overlapping edges on one line do meet', () => {
    expect(
      selfIntersects([
        [0, 0],
        [3, 0],
        [3, 2],
        [1, 0],
        [0, 2],
      ]),
    ).toBe(true)
  })
})
