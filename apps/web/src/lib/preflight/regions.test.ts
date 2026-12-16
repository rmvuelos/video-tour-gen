import { describe, expect, test } from 'vitest'
import { polygonArea } from '../scene/geometry'
import type { Point, Scene } from '../scene/schema'
import { roomPolygonAt } from './regions'
import { emptyScene, smallFlat } from './test-scene'

const scene = (...segments: [Point, Point][]): Scene => ({
  ...emptyScene,
  levels: [
    {
      ...emptyScene.levels[0]!,
      walls: segments.map(([a, b], i) => ({
        id: `wall_${i}`,
        a,
        b,
        thicknessM: 0.1,
        prov: { source: 'user' },
        openings: [],
      })),
    },
  ],
})

const square = (gap = 0): [Point, Point][] => [
  [
    [0, 0],
    [4, 0],
  ],
  [
    [4, 0],
    [4, 4],
  ],
  [
    [4, 4],
    [0, 4],
  ],
  [
    [0, 4],
    [0, gap],
  ],
]

const sorted = (polygon: Point[] | null) =>
  polygon && [...polygon].sort((p, q) => p[0] - q[0] || p[1] - q[1])

describe('roomPolygonAt', () => {
  test('finds the closed loop that holds the point', () => {
    const polygon = roomPolygonAt(scene(...square()), [2, 2])
    expect(sorted(polygon)).toEqual([
      [0, 0],
      [0, 4],
      [4, 0],
      [4, 4],
    ])
  })

  test('keeps only real corners where walls meet in T junctions', () => {
    const living = roomPolygonAt(smallFlat, [2.5, 2])
    expect(living).toHaveLength(4)
    expect(polygonArea(living!)).toBeCloseTo(20)
    expect(polygonArea(roomPolygonAt(smallFlat, [6.5, 3])!)).toBeCloseTo(7.2)
    expect(polygonArea(roomPolygonAt(smallFlat, [6.5, 0.8])!)).toBeCloseTo(4.8)
  })

  test('splits walls that cross each other', () => {
    const grid = scene(
      [
        [0, 0],
        [9, 0],
      ],
      [
        [0, 3],
        [9, 3],
      ],
      [
        [0, 6],
        [9, 6],
      ],
      [
        [0, 0],
        [0, 6],
      ],
      [
        [9, 0],
        [9, 6],
      ],
      [
        [3, 0],
        [3, 6],
      ],
    )
    expect(polygonArea(roomPolygonAt(grid, [1, 1])!)).toBeCloseTo(9)
    expect(polygonArea(roomPolygonAt(grid, [6, 4.5])!)).toBeCloseTo(18)
  })

  test('is null for a point outside, for an open loop and for no walls', () => {
    expect(roomPolygonAt(scene(...square()), [9, 9])).toBeNull()
    expect(roomPolygonAt(scene(...square(0.05)), [2, 2])).toBeNull()
    expect(roomPolygonAt(emptyScene, [1, 1])).toBeNull()
  })

  test('closes gaps up to 1 cm', () => {
    expect(roomPolygonAt(scene(...square(0.008)), [2, 2])).not.toBeNull()
  })

  test('ignores a wall that dangles inside the loop', () => {
    const polygon = roomPolygonAt(
      scene(
        ...square(),
        [
          [2, 0],
          [2, 2],
        ],
        [
          [0, 4],
          [0, 4],
        ],
      ),
      [3, 3],
    )
    expect(polygonArea(polygon!)).toBeCloseTo(16)
    expect(polygon).toHaveLength(4)
  })

  test('picks the innermost loop when one is nested in another', () => {
    const nested = scene(
      ...square(),
      [
        [1, 1],
        [3, 1],
      ],
      [
        [3, 1],
        [3, 3],
      ],
      [
        [3, 3],
        [1, 3],
      ],
      [
        [1, 3],
        [1, 1],
      ],
    )
    expect(polygonArea(roomPolygonAt(nested, [2, 2])!)).toBeCloseTo(4)
    expect(polygonArea(roomPolygonAt(nested, [0.5, 0.5])!)).toBeCloseTo(16)
  })
})
