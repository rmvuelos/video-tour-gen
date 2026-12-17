import { describe, expect, test } from 'vitest'
import { editorReducer, initEditor, type EditorAction } from './editor'
import { removal, nudge, STEP_M, BIG_STEP_M } from './nudge'
import { smallFlat } from './test-scene'

const level = smallFlat.levels[0]!
const south = level.walls[0]! // (0,0)-(8,0), door at 2.0, 0.9 wide
const east = level.walls[1]! // (8,0)-(8,4)
const door = south.openings[0]!

const apply = (action: EditorAction | null) =>
  editorReducer(initEditor(smallFlat), action as EditorAction).scene

describe('steps', () => {
  test('are 5 cm, and 50 cm with Shift', () => {
    expect([STEP_M, BIG_STEP_M]).toEqual([0.05, 0.5])
  })
})

describe('nudge', () => {
  test('moves a wall by the vector, both ends', () => {
    const action = nudge(smallFlat, { kind: 'wall', id: south.id }, 0.05, 0.5)
    expect(action).toEqual({ type: 'moveWall', id: south.id, a: [0.05, 0.5], b: [8.05, 0.5] })
  })

  test('moves a room by the vector, every vertex, to the millimetre', () => {
    const room = level.rooms[0]!
    const action = nudge(smallFlat, { kind: 'room', id: room.id }, 0.1, 0.2)
    expect(action).toMatchObject({ type: 'updateRoom', id: room.id })
    const moved = apply(action).levels[0]!.rooms[0]!.polygon
    room.polygon.forEach((p, i) => {
      expect(moved[i]![0]).toBeCloseTo(p[0] + 0.1, 6)
      expect(moved[i]![1]).toBeCloseTo(p[1] + 0.2, 6)
    })
  })

  test('moves an opening along its wall: only the component along the wall counts', () => {
    const sel = { kind: 'opening', id: door.id } as const
    expect(nudge(smallFlat, sel, 0.5, 0)).toEqual({
      type: 'updateOpening',
      id: door.id,
      patch: { offsetM: 2.5 },
    })
    expect(nudge(smallFlat, sel, -0.05, 0.5)).toMatchObject({ patch: { offsetM: 1.95 } })
    expect(nudge(smallFlat, sel, 0, 0.5)).toBeNull() // across the wall
  })

  test('refuses to push an opening onto its neighbour', () => {
    const wall = level.walls.find((w) => w.openings.length === 2)!
    const [first, second] = [...wall.openings].sort((p, q) => p.offsetM - q.offsetM)
    const gap = second!.offsetM - first!.offsetM
    const sel = { kind: 'opening', id: second!.id } as const
    const dir = Math.sign(wall.b[0] - wall.a[0]) // the walls of the flat run along x
    expect(nudge(smallFlat, sel, -(gap - 0.1) * dir, 0)).toBeNull()
  })

  test('keeps an opening inside its wall', () => {
    const sel = { kind: 'opening', id: door.id } as const
    expect(nudge(smallFlat, sel, -5, 0)).toMatchObject({ patch: { offsetM: 0.45 } })
    expect(nudge(smallFlat, sel, 50, 0)).toMatchObject({ patch: { offsetM: 7.55 } })
    const at = apply(nudge(smallFlat, sel, -5, 0))
    expect(nudge(at, sel, -0.05, 0)).toBeNull() // already at the end
  })

  test('moves the tour start while it stays inside a room', () => {
    const start = smallFlat.tour.start
    const action = nudge(smallFlat, { kind: 'start', id: 'start' }, 0.05, 0)
    expect(action).toMatchObject({
      type: 'setTourStart',
      position: [start.position[0] + 0.05, start.position[1]],
      yawDeg: start.yawDeg,
    })
    expect(nudge(smallFlat, { kind: 'start', id: 'start' }, 50, 0)).toBeNull()
  })

  test('refuses to leave the plane', () => {
    const far = apply({ type: 'moveWall', id: east.id, a: [999.99, 0], b: [999.99, 4] })
    expect(nudge(far, { kind: 'wall', id: east.id }, 0.05, 0)).toBeNull()
  })

  test('has nothing to move for photos, nulls and unknown ids', () => {
    expect(nudge(smallFlat, null, 1, 0)).toBeNull()
    expect(nudge(smallFlat, { kind: 'photo', id: 'x' }, 1, 0)).toBeNull()
    expect(nudge(smallFlat, { kind: 'wall', id: 'nope' }, 1, 0)).toBeNull()
    expect(nudge(smallFlat, { kind: 'room', id: 'nope' }, 1, 0)).toBeNull()
    expect(nudge(smallFlat, { kind: 'opening', id: 'nope' }, 1, 0)).toBeNull()
  })
})

describe('removal', () => {
  test('says what to dispatch and what to announce for each kind', () => {
    expect(removal(smallFlat, { kind: 'wall', id: 'w' })).toEqual({
      action: { type: 'deleteWall', id: 'w' },
      name: 'Wall',
      message: 'Wall deleted',
    })
    expect(removal(smallFlat, { kind: 'opening', id: 'o' })).toEqual({
      action: { type: 'deleteOpening', id: 'o' },
      name: 'Opening',
      message: 'Opening deleted',
    })
    expect(removal(smallFlat, { kind: 'room', id: 'r' })).toEqual({
      action: { type: 'deleteRoom', id: 'r' },
      name: 'Room',
      message: 'Room deleted',
    })
  })

  test('says what goes with a wall: its openings', () => {
    const wall = level.walls.find((w) => w.openings.length === 2)!
    expect(removal(smallFlat, { kind: 'wall', id: wall.id })?.message).toBe(
      'Wall and 2 openings deleted',
    )
    const one = level.walls.find((w) => w.openings.length === 1)!
    expect(removal(smallFlat, { kind: 'wall', id: one.id })?.message).toBe(
      'Wall and 1 opening deleted',
    )
  })

  test('says what goes with a room: the photos that lose it', () => {
    const [first] = smallFlat.photos
    const room = level.rooms.find((r) => r.id === first!.roomId)!
    const count = smallFlat.photos.filter((p) => p.roomId === room.id).length
    const noun = count === 1 ? 'photo' : 'photos'
    expect(removal(smallFlat, { kind: 'room', id: room.id })?.message).toBe(
      `Room deleted, ${count} ${noun} unassigned`,
    )
  })

  test('the tour start, a photo and no selection cannot be deleted', () => {
    expect(removal(smallFlat, { kind: 'start', id: 'start' })).toBeNull()
    expect(removal(smallFlat, { kind: 'photo', id: 'p' })).toBeNull()
    expect(removal(smallFlat, null)).toBeNull()
  })
})
