import type { BufferGeometry } from 'three'
import { describe, expect, test } from 'vitest'
import { polygonAreaM2, roomFloorGeometry } from './room-floor'
import type { Point } from '../scene/schema'

// Concave L shape so earcut has real work to do: 4 * 2 + 2 * 2 = 12 m2.
const L_SHAPE: Point[] = [
  [0, 0],
  [4, 0],
  [4, 2],
  [2, 2],
  [2, 4],
  [0, 4],
]

type Vec = [number, number, number]

function triangles(geometry: BufferGeometry) {
  const pos = geometry.getAttribute('position')
  const index = geometry.getIndex()!
  const vertex = (i: number): Vec => [pos.getX(i), pos.getY(i), pos.getZ(i)]
  const out: { area: number; normalY: number }[] = []
  for (let i = 0; i < index.count; i += 3) {
    const a = vertex(index.getX(i))
    const b = vertex(index.getX(i + 1))
    const c = vertex(index.getX(i + 2))
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Vec
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as Vec
    const n: Vec = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    out.push({ area: Math.hypot(...n) / 2, normalY: n[1] })
  }
  return out
}

describe('polygonAreaM2', () => {
  test('is the absolute shoelace area whatever the winding', () => {
    expect(polygonAreaM2(L_SHAPE)).toBeCloseTo(12)
    expect(polygonAreaM2([...L_SHAPE].reverse())).toBeCloseTo(12)
  })
})

describe('roomFloorGeometry', () => {
  test.each([
    ['counter-clockwise', L_SHAPE],
    ['clockwise', [...L_SHAPE].reverse()],
  ])('triangulates a %s concave polygon to its exact area, facing up', (_name, polygon) => {
    const tris = triangles(roomFloorGeometry(polygon))
    expect(tris.reduce((sum, t) => sum + t.area, 0)).toBeCloseTo(12)
    expect(tris.every((t) => t.normalY > 0)).toBe(true)
  })

  test('maps the plan to (x, 0, -y): the floor is not mirrored', () => {
    const geometry = roomFloorGeometry(L_SHAPE)
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox!
    expect([min.x, max.x, min.z]).toEqual([0, 4, -4])
    expect(max.z).toBeCloseTo(0)
    expect(max.y).toBe(0)
  })
})
