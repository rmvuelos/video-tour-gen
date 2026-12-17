import { describe, expect, test } from 'vitest'
import { nearestEnd, nearestWall, withoutWall } from './hit'
import { smallFlat } from './test-scene'

const [south, east] = smallFlat.levels[0]!.walls // (0,0)-(8,0) and (8,0)-(8,4), 0.2 thick

describe('nearestWall', () => {
  test('finds the wall under a point, with the distance along it', () => {
    const hit = nearestWall(smallFlat, [3, 0.05], 0.05)
    expect(hit?.wall.id).toBe(south!.id)
    expect(hit?.along).toBeCloseTo(3, 6)
    expect(hit?.distance).toBeCloseTo(0.05, 6)
  })

  test('counts the thickness: a point on the edge of the wall is on it', () => {
    expect(nearestWall(smallFlat, [3, 0.1], 0.01)?.wall.id).toBe(south!.id)
    expect(nearestWall(smallFlat, [3, 0.15], 0.01)).toBeNull()
  })

  test('the tolerance widens a thin wall for the pointer', () => {
    expect(nearestWall(smallFlat, [3, 0.3], 0.3)?.wall.id).toBe(south!.id)
  })

  test('takes the closest of two walls and clamps the position to the wall', () => {
    const hit = nearestWall(smallFlat, [7.95, 0.02], 0.2)
    expect(hit?.wall.id).toBe(south!.id) // closer to the south wall than to the east one
    expect(nearestWall(smallFlat, [8.1, -0.05], 0.3)?.along).toBeLessThanOrEqual(8)
    expect(nearestWall(smallFlat, [8.05, 3], 0.1)?.wall.id).toBe(east!.id)
  })

  test('is null far from every wall, in an empty scene', () => {
    expect(nearestWall(smallFlat, [4, 2], 0.1)).toBeNull()
    const empty = { ...smallFlat, levels: [{ ...smallFlat.levels[0]!, walls: [] }] }
    expect(nearestWall(empty, [0, 0], 1)).toBeNull()
  })

  test('a wall of no length is not hit', () => {
    const dot = {
      ...smallFlat,
      levels: [{ ...smallFlat.levels[0]!, walls: [{ ...south!, b: south!.a }] }],
    }
    expect(nearestWall(dot, [0, 0], 1)?.along).toBe(0)
  })
})

describe('nearestEnd', () => {
  test('tells which end is within the tolerance, the closer one first', () => {
    expect(nearestEnd(south!, [0.05, 0.05], 0.2)).toBe('a')
    expect(nearestEnd(south!, [7.9, 0], 0.2)).toBe('b')
    expect(nearestEnd(south!, [4, 0], 0.2)).toBeNull()
    expect(nearestEnd({ ...south!, b: [0.1, 0] }, [0.09, 0], 0.5)).toBe('b')
  })
})

describe('withoutWall', () => {
  test('is the scene minus one wall, for snapping to the rest', () => {
    const rest = withoutWall(smallFlat, south!.id)
    expect(rest.levels[0]!.walls).toHaveLength(smallFlat.levels[0]!.walls.length - 1)
    expect(withoutWall(smallFlat, 'nope')).toBe(smallFlat)
  })
})
