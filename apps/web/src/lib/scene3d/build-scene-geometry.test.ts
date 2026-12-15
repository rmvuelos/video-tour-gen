import type { BufferGeometry } from 'three'
import { describe, expect, test } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { buildSceneGeometry } from './build-scene-geometry'
import type { Point, SceneInput } from './types'

const scene = fixture as unknown as SceneInput
const built = buildSceneGeometry(scene)
const wall = (id: string) => built.walls.find((w) => w.name === `wall:${id}`)!
const room = (id: string) => built.rooms.find((r) => r.name === `room:${id}`)!

function bounds(geometry: BufferGeometry) {
  geometry.computeBoundingBox()
  return geometry.boundingBox!
}

function inside([x, y]: Point, polygon: readonly Point[]) {
  let hit = false
  polygon.forEach(([xi, yi], i) => {
    const [xj, yj] = polygon[(i + polygon.length - 1) % polygon.length]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  })
  return hit
}

describe('buildSceneGeometry on small-flat', () => {
  test('names one node per wall, room and opening', () => {
    expect(built.walls.map((w) => w.name).sort()).toEqual(
      ['w_e', 'w_i1', 'w_i2', 'w_n', 'w_s', 'w_w'].map((id) => `wall:${id}`),
    )
    expect(built.rooms.map((r) => r.name).sort()).toEqual(
      ['r_bath', 'r_bed', 'r_living'].map((id) => `room:${id}`),
    )
    expect(built.openings).toHaveLength(5)
    expect(built.openings.map((o) => o.name)).toContain('opening:o_entry')
  })

  test('wall boxes follow the 2D axis with Z = -y and the level height', () => {
    const south = bounds(wall('w_s').geometry)
    expect(south.min.x).toBeCloseTo(-0.1)
    expect(south.max.x).toBeCloseTo(8.1)
    expect(south.min.y).toBe(0)
    expect(south.max.y).toBeCloseTo(2.5)
    const north = bounds(wall('w_n').geometry)
    expect(north.min.z).toBeCloseTo(-4.1)
    expect(north.max.z).toBeCloseTo(-3.9)
  })

  test('walls carry the vtg extras', () => {
    expect(wall('w_i1').extras.vtg).toMatchObject({ thicknessM: 0.1, heightM: 2.5 })
  })

  test('a wall with openings is split into more pieces than a plain one', () => {
    const count = (id: string) => wall(id).geometry.getIndex()!.count / 36 // 12 triangles per box
    expect(count('w_e')).toBe(1)
    expect(count('w_s')).toBe(3)
    expect(count('w_n')).toBe(7)
    expect(count('w_i1')).toBe(5)
  })

  test('openings sit at their centre, measured from a along the axis', () => {
    const entry = built.openings.find((o) => o.name === 'opening:o_entry')!
    expect(entry.position[0]).toBeCloseTo(2)
    expect(entry.position[1]).toBeCloseTo(1.05)
    expect(entry.position[2]).toBeCloseTo(0)
    // w_n runs from (8, 4) to (0, 4): offset 1.5 from a is x = 6.5.
    const bed = built.openings.find((o) => o.name === 'opening:o_win_bed')!
    expect(bed.position[0]).toBeCloseTo(6.5)
    expect(bed.position[1]).toBeCloseTo(1.5)
    expect(bed.position[2]).toBeCloseTo(-4)
    expect(bed.extras.vtg).toMatchObject({ type: 'window', sillM: 0.9 })
  })

  test('rooms are floors with their exact area, in extras and in geometry', () => {
    expect(room('r_living').extras.vtg.areaM2).toBeCloseTo(20)
    expect(built.rooms.reduce((sum, r) => sum + r.extras.vtg.areaM2, 0)).toBeCloseTo(32)
    const living = bounds(room('r_living').geometry)
    expect(living.max.z).toBeCloseTo(0)
    expect(living.min.z).toBeCloseTo(-4)
  })

  test('colours come from materials, as linear sRGB', () => {
    expect(wall('w_s').color[0]).toBeCloseTo(0.8879, 3) // #F2 = 242
    expect(room('r_bath').color[0]).toBeCloseTo(0.701, 2) // #DADDE0
    expect(room('r_living').color[0]).toBeGreaterThan(room('r_living').color[2])
  })

  test('the start camera is inside a room, at eye height', () => {
    const { position } = built.camera
    const plan: Point = [position[0], -position[2]]
    const rooms = scene.levels.flatMap((l) => l.rooms)
    expect(rooms.some((r) => inside(plan, r.polygon))).toBe(true)
    expect(position[1]).toBe(1.6)
  })
})
