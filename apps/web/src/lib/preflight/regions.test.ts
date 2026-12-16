import { describe, expect, test } from 'vitest'
import { polygonArea } from '../scene/geometry'
import type { Point, Scene } from '../scene/schema'
import { roomPolygonAt, simplePolygon } from './regions'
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

  test('is null when the loop is tied to an island by a bridge wall', () => {
    const island = scene(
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
      [
        [0, 2],
        [1, 2],
      ],
    )
    expect(roomPolygonAt(island, [0.5, 0.5])).toBeNull()
    expect(polygonArea(roomPolygonAt(island, [2, 2])!)).toBeCloseTo(4)
  })

  test('merges the three crossings of walls that meet at one point', () => {
    const cross = scene(
      ...square(),
      [
        [0, 0],
        [4, 4],
      ],
      [
        [0, 4],
        [4, 0],
      ],
      [
        [0, 2],
        [4, 2],
      ],
    )
    const bottom = roomPolygonAt(cross, [2, 0.5])
    expect(polygonArea(bottom!)).toBeCloseTo(4)
    expect(bottom).toHaveLength(3)
  })

  test('overlapping collinear walls still close the loop', () => {
    const overlap = scene(
      [
        [0, 0],
        [3, 0],
      ],
      [
        [1, 0],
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
        [0, 0],
      ],
    )
    expect(polygonArea(roomPolygonAt(overlap, [2, 2])!)).toBeCloseTo(16)
  })

  test('does not depend on the order of the walls or on chained 1 cm gaps', () => {
    const walls: [Point, Point][] = [
      [
        [0, 0],
        [4, 0],
      ],
      [
        [4, 0.008],
        [4, 4],
      ],
      [
        [4, 4],
        [0, 4],
      ],
      [
        [0, 4],
        [0, 0.008],
      ],
      [
        [0, 0.016],
        [0, 0.02],
      ],
    ]
    const forward = roomPolygonAt(scene(...walls), [2, 2])
    const backward = roomPolygonAt(scene(...[...walls].reverse()), [2, 2])
    expect(forward).not.toBeNull()
    expect(sorted(backward)).toEqual(sorted(forward))
  })

  test('rounds the vertices to the millimetre', () => {
    const polygon = roomPolygonAt(
      scene(
        [
          [0.0004, 0],
          [4.1236, 0],
        ],
        [
          [4.1236, 0],
          [4.1236, 4],
        ],
        [
          [4.1236, 4],
          [0, 4],
        ],
        [
          [0, 4],
          [0.0004, 0],
        ],
      ),
      [2, 2],
    )
    expect(sorted(polygon)).toEqual([
      [0, 0],
      [0, 4],
      [4.124, 0],
      [4.124, 4],
    ])
  })

  test('handles 200 walls, a 9 x 9 block of rooms, in under 200 ms', () => {
    const lines: [Point, Point][] = []
    for (let line = 0; line < 10; line++) {
      for (let k = 0; k < 10; k++) {
        lines.push(
          [
            [k, line],
            [k + 1, line],
          ],
          [
            [line, k],
            [line, k + 1],
          ],
        )
      }
    }
    const block = scene(...lines)
    const start = performance.now()
    const polygon = roomPolygonAt(block, [4.5, 4.5])
    expect(performance.now() - start).toBeLessThan(200)
    expect(polygonArea(polygon!)).toBeCloseTo(1)
  })
})

describe('simplePolygon', () => {
  test('keeps the corners, rounded to the millimetre', () => {
    expect(
      simplePolygon([
        [0, 0],
        [2, 0],
        [4.0004, 0],
        [4.0004, 3],
        [0, 3],
      ]),
    ).toEqual([
      [0, 0],
      [4, 0],
      [4, 3],
      [0, 3],
    ])
  })

  test('is null when fewer than three corners are left', () => {
    expect(
      simplePolygon([
        [0, 0],
        [1, 0],
        [2, 0],
      ]),
    ).toBeNull()
    expect(
      simplePolygon([
        [0, 0],
        [2, 0],
      ]),
    ).toBeNull()
    expect(simplePolygon([])).toBeNull()
  })
})
