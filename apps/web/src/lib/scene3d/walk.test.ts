import { describe, expect, test } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { Scene as SceneSchema, type Opening, type Scene, type Wall } from '../scene/schema'
import { startCamera } from './camera'
import {
  axesFromKeys,
  frameDt,
  buildColliders,
  lookWalk,
  moveCircle,
  roomAt,
  startWalk,
  stepWalk,
  walkCamera,
  WALK_RADIUS_M,
  WALK_SPEED_MPS,
  type Blocker,
  type Vec2,
} from './walk'

const scene = fixture as unknown as Scene
const PROV = { source: 'user' } as const

const opening = (type: Opening['type'], offsetM: number, widthM = 0.9): Opening => ({
  id: `o_${type}`,
  type,
  offsetM,
  widthM,
  heightM: type === 'window' ? 1.2 : 2.1,
  sillM: type === 'window' ? 0.9 : 0,
  prov: PROV,
})

// A 10 m wall along the plan x axis at y = 0, 0.2 m thick, with the given openings.
const wallWith = (...openings: Opening[]): Wall => ({
  id: 'w',
  a: [0, 0],
  b: [10, 0],
  thicknessM: 0.2,
  prov: PROV,
  openings,
})
const blockersOf = (...openings: Opening[]): Blocker[] =>
  buildColliders({
    ...scene,
    levels: [{ ...scene.levels[0]!, walls: [wallWith(...openings)] }],
  })

// Walks the circle from `from` by `delta`, one frame.
const walk = (blockers: Blocker[], from: Vec2, delta: Vec2) =>
  moveCircle(from, delta, blockers, WALK_RADIUS_M)

describe('moveCircle', () => {
  test('does not go through a wall', () => {
    const end = walk(blockersOf(), { x: 3, y: 1 }, { x: 0, y: -2 })
    expect(end.y).toBeGreaterThanOrEqual(0.1 + WALK_RADIUS_M - 1e-6)
    expect(end.x).toBeCloseTo(3)
  })

  test('goes through a door', () => {
    const end = walk(blockersOf(opening('door', 5)), { x: 5, y: 1 }, { x: 0, y: -2 })
    expect(end.x).toBeCloseTo(5)
    expect(end.y).toBeCloseTo(-1)
  })

  test('goes through an opening without a leaf', () => {
    const end = walk(blockersOf(opening('opening', 5)), { x: 5, y: 1 }, { x: 0, y: -2 })
    expect(end.y).toBeCloseTo(-1)
  })

  test('does not go through a window', () => {
    const end = walk(blockersOf(opening('window', 5)), { x: 5, y: 1 }, { x: 0, y: -2 })
    expect(end.y).toBeGreaterThanOrEqual(0.1 + WALK_RADIUS_M - 1e-6)
  })

  test('does not fit through a gap narrower than the circle', () => {
    const end = walk(blockersOf(opening('door', 5, 0.4)), { x: 5, y: 1 }, { x: 0, y: -2 })
    expect(end.y).toBeGreaterThan(0)
  })

  test('slides along the wall when moving diagonally against it', () => {
    const end = walk(blockersOf(), { x: 3, y: 1 }, { x: 1, y: -1 })
    expect(end.x).toBeCloseTo(4, 1)
    expect(end.y).toBeCloseTo(0.1 + WALK_RADIUS_M, 1)
  })

  test('slides along a wall that is not axis aligned, keeping its distance', () => {
    const diagonal: Blocker = {
      cx: 0,
      cy: 0,
      ux: Math.SQRT1_2,
      uy: Math.SQRT1_2,
      halfLength: 5,
      halfThickness: 0.1,
    }
    const along = (p: Vec2) => (p.x + p.y) * Math.SQRT1_2
    const side = (p: Vec2) => (p.y - p.x) * Math.SQRT1_2
    const from = { x: 1, y: -0.2 }
    // One metre along the wall plus 0.6 m into it.
    const delta = { x: Math.SQRT1_2 * 0.4, y: Math.SQRT1_2 * 1.6 }
    const end = moveCircle(from, delta, [diagonal], WALK_RADIUS_M)
    expect(Math.abs(side(end))).toBeCloseTo(0.1 + WALK_RADIUS_M, 3)
    expect(along(end) - along(from)).toBeCloseTo(1, 1)
  })

  test('does not tunnel through a thin wall at high speed', () => {
    const thin: Wall = { ...wallWith(), thicknessM: 0.05 }
    const blockers = buildColliders({
      ...scene,
      levels: [{ ...scene.levels[0]!, walls: [thin] }],
    })
    const end = walk(blockers, { x: 3, y: 0.5 }, { x: 0, y: -50 })
    expect(end.y).toBeGreaterThan(0)
  })

  test('pushes a start that is inside a wall out of it', () => {
    const end = walk(blockersOf(), { x: 3, y: 0.02 }, { x: 0, y: 0 })
    expect(Math.abs(end.y)).toBeGreaterThanOrEqual(0.1 + WALK_RADIUS_M - 1e-6)
  })

  test('moves freely when nothing is near', () => {
    const end = walk(blockersOf(), { x: 3, y: 3 }, { x: 1, y: 2 })
    expect(end.x).toBeCloseTo(4)
    expect(end.y).toBeCloseTo(5)
  })
})

describe('startWalk and walkCamera', () => {
  test('starts at tour.start with its yaw and eye height', () => {
    const state = startWalk(scene, buildColliders(scene))
    expect(state.x).toBeCloseTo(2.5)
    expect(state.y).toBeCloseTo(2)
    expect(state.yaw).toBe(0)
    const cam = walkCamera(state, scene.tour.start.eyeHeightM)
    expect(cam.position).toEqual([2.5, 1.6, -2])
    expect(cam.target[0]).toBeCloseTo(3.5)
    expect(cam.target[2]).toBeCloseTo(-2)
  })

  test('uses the yaw of tour.start, counter-clockwise from +x', () => {
    const north: Scene = {
      ...scene,
      tour: { start: { ...scene.tour.start, yawDeg: 90 } },
    }
    const state = startWalk(north, buildColliders(north))
    expect(state.yaw).toBeCloseTo(Math.PI / 2)
    expect(walkCamera(state, 1.6)).toEqual(startCamera(north.tour.start))
  })
})

describe('axesFromKeys', () => {
  test('maps WASD, arrows, Q and E to move and turn axes', () => {
    expect(axesFromKeys(new Set(['KeyW', 'KeyD']))).toEqual({ forward: 1, strafe: 1, turn: 0 })
    expect(axesFromKeys(new Set(['ArrowDown', 'KeyA']))).toEqual({
      forward: -1,
      strafe: -1,
      turn: 0,
    })
    expect(axesFromKeys(new Set(['ArrowLeft']))).toEqual({ forward: 0, strafe: 0, turn: 1 })
    expect(axesFromKeys(new Set(['KeyE']))).toEqual({ forward: 0, strafe: 0, turn: -1 })
    expect(axesFromKeys(new Set(['KeyQ', 'KeyE']))).toEqual({ forward: 0, strafe: 0, turn: 0 })
  })
})

describe('frameDt', () => {
  test('uses the real frame time while moving, capped', () => {
    expect(frameDt(0.016, true)).toBe(0.016)
    expect(frameDt(2, true)).toBe(0.1)
  })

  test('uses one 60 Hz frame for the first frame after standing still', () => {
    expect(frameDt(3.5, false)).toBeCloseTo(1 / 60)
  })
})

describe('stepWalk and lookWalk', () => {
  const open: Blocker[] = []
  const at = { x: 0, y: 0, yaw: 0 }

  test('walks forward at the walking speed along the view direction', () => {
    const next = stepWalk(at, { forward: 1, strafe: 0, turn: 0 }, 1, open)
    expect(next.x).toBeCloseTo(WALK_SPEED_MPS * 0.1) // the frame time is capped at 0.1 s
    const up = stepWalk({ ...at, yaw: Math.PI / 2 }, { forward: 1, strafe: 0, turn: 0 }, 0.1, open)
    expect(up.y).toBeCloseTo(WALK_SPEED_MPS * 0.1)
    expect(up.x).toBeCloseTo(0)
  })

  test('does not move faster diagonally', () => {
    const next = stepWalk(at, { forward: 1, strafe: 1, turn: 0 }, 0.1, open)
    expect(Math.hypot(next.x, next.y)).toBeCloseTo(WALK_SPEED_MPS * 0.1)
  })

  test('strafe to the right goes towards -y when looking along +x', () => {
    expect(stepWalk(at, { forward: 0, strafe: 1, turn: 0 }, 0.1, open).y).toBeLessThan(0)
  })

  test('turns left with a positive turn and keeps the position', () => {
    const next = stepWalk(at, { forward: 0, strafe: 0, turn: 1 }, 0.1, open)
    expect(next.yaw).toBeGreaterThan(0)
    expect(next.x).toBe(0)
  })

  test('does not mutate the previous state', () => {
    const before = { ...at }
    stepWalk(at, { forward: 1, strafe: 0, turn: 1 }, 0.1, open)
    expect(at).toEqual(before)
  })

  test('stops against a wall instead of crossing it', () => {
    const blockers = blockersOf()
    let state = { x: 3, y: 1, yaw: -Math.PI / 2 }
    for (let i = 0; i < 100; i++)
      state = stepWalk(state, { forward: 1, strafe: 0, turn: 0 }, 0.016, blockers)
    expect(state.y).toBeGreaterThan(0)
  })

  test.each([0, NaN, Infinity, -1])('does not move, or produce NaN, with dt = %s', (dt) => {
    const state = { x: 1, y: 2, yaw: 0.5 }
    expect(stepWalk(state, { forward: 1, strafe: 1, turn: 1 }, dt, open)).toEqual(state)
  })

  test('lookWalk adds to the yaw only', () => {
    expect(lookWalk({ x: 1, y: 2, yaw: 0.5 }, 0.25)).toEqual({ x: 1, y: 2, yaw: 0.75 })
  })
})

describe('buildColliders on the small flat fixture', () => {
  const blockers = buildColliders(scene)

  test('lets the circle through the front door and keeps it inside otherwise', () => {
    // w_s door: offset 2.0, width 0.9 on the south wall (y = 0).
    expect(walk(blockers, { x: 2, y: 1 }, { x: 0, y: -2 }).y).toBeCloseTo(-1)
    expect(walk(blockers, { x: 3.5, y: 1 }, { x: 0, y: -2 }).y).toBeGreaterThan(0)
  })
})

// Corners, junctions and neighbouring openings: the resolver must leave the circle clear of every
// wall piece at once, not only of the last one it pushed against.
describe('moveCircle around corners and openings', () => {
  const wall = (id: string, a: [number, number], b: [number, number], openings: Opening[] = []) =>
    ({ ...wallWith(...openings), id, a, b }) as Wall
  const collidersOf = (...walls: Wall[]) =>
    buildColliders({ ...scene, levels: [{ ...scene.levels[0]!, walls }] })
  // Smallest distance from the point to any blocker rectangle.
  const clearance = (p: Vec2, blockers: Blocker[]) =>
    Math.min(
      ...blockers.map((b) => {
        const dx = p.x - b.cx
        const dy = p.y - b.cy
        const u = dx * b.ux + dy * b.uy
        const v = -dx * b.uy + dy * b.ux
        return Math.hypot(
          Math.max(Math.abs(u) - b.halfLength, 0),
          Math.max(Math.abs(v) - b.halfThickness, 0),
        )
      }),
    )
  const CLEAR = WALK_RADIUS_M - 1e-6

  test('a convex corner hit diagonally leaves the circle clear', () => {
    const blockers = collidersOf(wall('a', [0, 0], [5, 0]), wall('b', [5, 0], [5, 5]))
    for (const from of [
      { x: 6.5, y: -1.5 },
      { x: 5.6, y: -0.8 },
    ]) {
      const end = walk(blockers, from, { x: -1.5, y: 1.5 })
      expect(clearance(end, blockers)).toBeGreaterThanOrEqual(CLEAR)
    }
  })

  test('a door jamb hit diagonally leaves the circle clear and does not go through', () => {
    const blockers = collidersOf(wall('a', [0, 0], [10, 0], [opening('door', 5, 1)]))
    const end = walk(blockers, { x: 4.2, y: 1 }, { x: 0.8, y: -1.4 })
    expect(clearance(end, blockers)).toBeGreaterThanOrEqual(CLEAR)
  })

  test('a concave L corner stays inside the room', () => {
    const blockers = collidersOf(wall('a', [0, 0], [10, 0]), wall('b', [0, 0], [0, 10]))
    const end = walk(blockers, { x: 1, y: 1 }, { x: -3, y: -3 })
    expect(clearance(end, blockers)).toBeGreaterThanOrEqual(CLEAR)
    expect(end.x).toBeGreaterThan(0)
    expect(end.y).toBeGreaterThan(0)
  })

  test('a T junction keeps the circle out of both walls', () => {
    const blockers = collidersOf(wall('a', [0, 0], [10, 0]), wall('b', [5, 0], [5, 6]))
    const end = walk(blockers, { x: 4, y: 3 }, { x: 3, y: -4 })
    expect(clearance(end, blockers)).toBeGreaterThanOrEqual(CLEAR)
    expect(end.x).toBeLessThan(5)
    expect(end.y).toBeGreaterThan(0)
  })

  test('walks around the free end of a wall', () => {
    const blockers = collidersOf(wall('a', [0, 0], [10, 0]))
    const end = walk(blockers, { x: 10.6, y: 1 }, { x: 0, y: -2 })
    expect(end.y).toBeCloseTo(-1)
    // Closer than the radius: it is pushed sideways past the end, not stuck on it.
    const close = walk(blockers, { x: 10.2, y: 1 }, { x: 0, y: -2 })
    expect(close.y).toBeLessThan(0)
    expect(close.x).toBeGreaterThanOrEqual(10.1 + WALK_RADIUS_M - 1e-6)
  })

  test('goes through a door set against the end of its wall', () => {
    const blockers = collidersOf(wall('a', [0, 0], [10, 0], [opening('door', 0.45, 0.9)]))
    const end = walk(blockers, { x: 0.45, y: 1 }, { x: 0, y: -2 })
    expect(end.y).toBeCloseTo(-1)
  })

  test('a window next to a door blocks only the window', () => {
    // Door 1.5..2.5, window 2.5..3.5.
    const blockers = collidersOf(
      wall('a', [0, 0], [10, 0], [opening('door', 2, 1), opening('window', 3, 1)]),
    )
    expect(walk(blockers, { x: 2, y: 1 }, { x: 0, y: -2 }).y).toBeCloseTo(-1)
    expect(walk(blockers, { x: 3, y: 1 }, { x: 0, y: -2 }).y).toBeGreaterThan(0)
    const slide = walk(blockers, { x: 2.1, y: 1 }, { x: 1, y: -2 })
    expect(clearance(slide, blockers)).toBeGreaterThanOrEqual(CLEAR)
  })
})

describe('buildColliders with levels', () => {
  test('the schema allows a single level, which is all the colliders cover', () => {
    const twoLevels = { ...scene, levels: [scene.levels[0], scene.levels[0]] }
    expect(SceneSchema.safeParse(twoLevels).success).toBe(false)
    expect(buildColliders(scene).length).toBeGreaterThan(0)
  })
})

describe('roomAt', () => {
  test('names the room that contains the point', () => {
    expect(roomAt(scene, { x: 2.5, y: 2 })).toBe('Salón-cocina')
    expect(roomAt(scene, { x: 6.5, y: 3 })).toBe('Dormitorio')
    expect(roomAt(scene, { x: 6.5, y: 0.8 })).toBe('Baño')
  })

  test('is null outside every room', () => {
    expect(roomAt(scene, { x: 20, y: 20 })).toBeNull()
    expect(roomAt(scene, { x: -1, y: 2 })).toBeNull()
  })
})
