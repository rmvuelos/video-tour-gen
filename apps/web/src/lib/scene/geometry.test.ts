import { describe, expect, it } from 'vitest'
import { readSceneJson } from '../../test-scene-files'
import { mToPx, normalizeYaw, polygonArea, pxToM, rescale } from './geometry'
import { Scene } from './schema'

const flat = Scene.parse(readSceneJson('fixtures/valid/small-flat.json'))
const canvas = Scene.parse(readSceneJson('fixtures/valid/canvas-minimal.json'))

describe('px <-> m', () => {
  const cal = { metersPerPx: 0.004, originPx: [200, 1100] as [number, number] }

  it('maps the origin to [0, 0] and flips y', () => {
    expect(pxToM([200, 1100], cal)).toEqual([0, 0])
    const [x, y] = pxToM([1200, 100], cal)
    expect(x).toBeCloseTo(4)
    expect(y).toBeCloseTo(4)
  })

  it('round-trips', () => {
    const [x, y] = mToPx(pxToM([640, 480], cal), cal)
    expect(x).toBeCloseTo(640)
    expect(y).toBeCloseTo(480)
  })
})

describe('normalizeYaw', () => {
  it.each([
    [0, 0],
    [360, 0],
    [-90, 270],
    [725, 5],
    [359.96, 0],
    [-0.04, 0],
    [12.34, 12.3],
  ])('%f -> %f', (input, expected) => {
    expect(normalizeYaw(input)).toBe(expected)
  })
})

describe('normalizeYaw guards', () => {
  it.each([NaN, Infinity, -Infinity])('throws RangeError for %f', (bad) => {
    expect(() => normalizeYaw(bad)).toThrow(RangeError)
  })
})

describe('polygonArea', () => {
  it('computes the small-flat rooms (32 m2 in total)', () => {
    const rooms = flat.levels[0]?.rooms ?? []
    const total = rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0)
    expect(total).toBeCloseTo(32)
  })

  it('ignores winding', () => {
    expect(
      polygonArea([
        [0, 0],
        [0, 2],
        [3, 2],
        [3, 0],
      ]),
    ).toBe(6)
  })
})

describe('rescale', () => {
  it('scales plane geometry, keeps the input untouched', () => {
    const before = structuredClone(flat)
    const scaled = rescale(flat, 2)
    expect(flat).toEqual(before)
    expect(scaled.plan?.calibration.metersPerPx).toBeCloseTo(0.008)
    const wall = scaled.levels[0]?.walls[0]
    expect(wall?.b).toEqual([16, 0])
    expect(wall?.thicknessM).toBe(0.2)
    expect(wall?.openings[0]?.offsetM).toBe(4)
    expect(scaled.photos[0]?.pose?.position).toEqual([1.2, 1.2])
    expect(scaled.photos[2]?.pose).toBeUndefined()
    expect(scaled.tour.start.position).toEqual([5, 4])
    const area = (s: typeof flat) => polygonArea(s.levels[0]?.rooms[0]?.polygon ?? [])
    expect(area(scaled)).toBeCloseTo(area(flat) * 4)
  })

  it.each([0, -1, NaN, Infinity])('throws RangeError for k = %f', (k) => {
    expect(() => rescale(flat, k)).toThrow(RangeError)
  })

  it('keeps plan null on canvas scenes', () => {
    expect(rescale(canvas, 0.5).plan).toBeNull()
  })

  it('stays a valid scene', () => {
    expect(Scene.safeParse(rescale(flat, 1.1)).success).toBe(true)
  })
})
