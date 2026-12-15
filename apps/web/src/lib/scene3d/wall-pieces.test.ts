import { Box3, BufferGeometry, Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { buildSceneGeometry } from './build-scene-geometry'
import type { OpeningInput, SceneInput, WallInput } from './types'

const PROV = { source: 'user' }
const small = fixture as unknown as SceneInput
const built = buildSceneGeometry(small)
const wallOf = (id: string) => built.walls.find((w) => w.name === `wall:${id}`)!

// One box per merged piece: the geometry keeps a group per piece.
function pieces(geometry: BufferGeometry): Box3[] {
  const pos = geometry.getAttribute('position')
  const index = geometry.getIndex()!
  return geometry.groups.map((g) => {
    const box = new Box3()
    for (let i = g.start; i < g.start + g.count; i++) {
      box.expandByPoint(new Vector3().fromBufferAttribute(pos, index.getX(i)))
    }
    return box
  })
}

const near = (box: Box3, [x0, x1, y0, y1, z0, z1]: number[]) => {
  const got = [box.min.x, box.max.x, box.min.y, box.max.y, box.min.z, box.max.z]
  got.forEach((v, i) => expect(v).toBeCloseTo([x0, x1, y0, y1, z0, z1][i]!, 5))
}

function sceneWith(wall: WallInput, heightM = 2.5): SceneInput {
  return {
    ...small,
    levels: [{ ...small.levels[0]!, heightM, walls: [wall], rooms: [] }],
  }
}
const door = (over: Partial<OpeningInput> = {}): OpeningInput => ({
  id: 'o',
  type: 'door',
  offsetM: 2,
  widthM: 1,
  heightM: 2.1,
  sillM: 0,
  prov: PROV,
  ...over,
})
const wallWith = (
  a: [number, number],
  b: [number, number],
  openings: OpeningInput[],
): WallInput => ({
  id: 'w',
  a,
  b,
  thicknessM: 0.2,
  prov: PROV,
  openings,
})

describe('wall pieces in world space', () => {
  test('a reversed wall (w_n, a -> b along -x) puts its window lintel at x = 8 - u', () => {
    // o_win_living: offset 5.5, width 1.5 from a = (8, 4): x in [1.75, 3.25]; lintel 2.1 to 2.5.
    const lintel = pieces(wallOf('w_n').geometry).find((p) => p.min.y > 2 && p.max.x < 4)
    near(lintel!, [1.75, 3.25, 2.1, 2.5, -4.1, -3.9])
  })

  test('a vertical wall (w_i1, +y) maps u to -z: the bathroom door lintel', () => {
    // o_door_bath: offset 0.8, width 0.7: u in [0.45, 1.15] -> z in [-1.15, -0.45].
    const lintel = pieces(wallOf('w_i1').geometry).find(
      (p) => p.min.y > 2 && p.max.z > -1.2 && p.min.z < -0.4,
    )
    near(lintel!, [4.95, 5.05, 2.1, 2.5, -1.15, -0.45])
  })

  test('a diagonal wall centres its door lintel on the axis point', () => {
    const wall = wallWith([0, 0], [3, 3], [door({ offsetM: Math.SQRT2 * 1.5 })])
    const [lintel] = pieces(buildSceneGeometry(sceneWith(wall)).walls[0]!.geometry).filter(
      (p) => p.min.y > 2,
    )
    const c = lintel!.getCenter(new Vector3())
    expect([c.x, c.y, c.z].map((v) => Number(v.toFixed(3)))).toEqual([1.5, 2.3, -1.5])
  })

  test.each([
    ['axis-aligned', wallWith([8, 0], [8, 4], [])],
    ['diagonal', wallWith([0, 0], [3, 2], [])],
  ])('the faces of a %s wall point away from its centre', (_name, wall) => {
    const { geometry } = buildSceneGeometry(sceneWith(wall)).walls[0]!
    const pos = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const centre = geometry.boundingBox ?? (geometry.computeBoundingBox(), geometry.boundingBox!)
    const mid = centre.getCenter(new Vector3())
    for (let i = 0; i < pos.count; i++) {
      const out = new Vector3().fromBufferAttribute(pos, i).sub(mid)
      expect(out.dot(new Vector3().fromBufferAttribute(normal, i))).toBeGreaterThan(0)
    }
  })
})

describe('degenerate walls', () => {
  test('a zero-length wall is skipped, with its openings', () => {
    const geometry = buildSceneGeometry(sceneWith(wallWith([1, 1], [1, 1], [door()])))
    expect(geometry.walls).toEqual([])
    expect(geometry.openings).toEqual([])
  })

  test('a wall fully covered by one opening has no pieces and is skipped', () => {
    const wall = wallWith([0, 0], [1, 0], [door({ offsetM: 0.5, widthM: 3, heightM: 2.5 })])
    const geometry = buildSceneGeometry(sceneWith(wall))
    expect(geometry.walls).toEqual([])
    expect(geometry.openings).toHaveLength(1)
  })
})
