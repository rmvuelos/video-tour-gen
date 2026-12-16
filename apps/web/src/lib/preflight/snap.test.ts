import { describe, expect, test } from 'vitest'
import { snapPoint } from './snap'
import { emptyScene, smallFlat } from './test-scene'

const OPTS = { radiusM: 0.15 }

describe('snapPoint', () => {
  test('prefers a wall end over the axis next to it', () => {
    const got = snapPoint([7.9, 0.04], smallFlat, OPTS)
    expect(got).toEqual({ point: [8, 0], kind: 'endpoint' })
  })

  test('slides onto the axis of a wall and names it', () => {
    const got = snapPoint([3.123, 0.1], smallFlat, OPTS)
    expect(got.kind).toBe('axis')
    expect(got.wallId).toBe(smallFlat.levels[0]!.walls[0]!.id)
    expect(got.point[0]).toBeCloseTo(3.123)
    expect(got.point[1]).toBeCloseTo(0)
  })

  test('does not snap to the axis beyond the wall ends', () => {
    expect(snapPoint([8.1, -0.1], emptyScene, OPTS).kind).toBe('grid')
    const got = snapPoint([8.12, 0.1], smallFlat, { radiusM: 0.05 })
    expect(got.kind).toBe('grid')
  })

  test('locks to 90 degrees from the previous point, length on the grid', () => {
    const got = snapPoint([2.03, 1.37], emptyScene, { radiusM: 0.1, from: [2, 0] })
    expect(got).toEqual({ point: [2, 1.35], kind: 'angle' })
  })

  test('locks to 45 degrees', () => {
    const got = snapPoint([1.52, 1.47], emptyScene, { radiusM: 0.1, from: [0, 0] })
    expect(got.kind).toBe('angle')
    expect(got.point[0]).toBeCloseTo(1.5, 1)
    expect(got.point[1]).toBeCloseTo(1.5, 1)
  })

  test('ignores the angle when too far from it, or on top of the previous point', () => {
    expect(snapPoint([1, 0.5], emptyScene, { radiusM: 0.1, from: [0, 0] }).kind).toBe('grid')
    expect(snapPoint([0, 0], emptyScene, { radiusM: 0.1, from: [0, 0] }).kind).toBe('grid')
  })

  test('falls back to the 5 cm grid without float noise', () => {
    expect(snapPoint([0.31, 0.62], emptyScene, OPTS)).toEqual({ point: [0.3, 0.6], kind: 'grid' })
  })

  test('a wall end beats the angle lock', () => {
    const got = snapPoint([8.02, 0.02], smallFlat, { ...OPTS, from: [8, 4] })
    expect(got.kind).toBe('endpoint')
  })
})
