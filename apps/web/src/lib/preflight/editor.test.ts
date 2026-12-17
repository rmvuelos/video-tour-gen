import { afterEach, describe, expect, test, vi } from 'vitest'
import { Scene as SceneSchema, type Calibration, type Scene } from '../scene/schema'
import {
  HISTORY_LIMIT,
  actions,
  editorReducer,
  initEditor,
  type EditorAction,
  type EditorState,
} from './editor'
import { cleanFlat, emptyScene, smallFlat } from './test-scene'

const run = (state: EditorState, ...list: EditorAction[]) => list.reduce(editorReducer, state)
const walls = (s: EditorState) => s.scene.levels[0]!.walls
const rooms = (s: EditorState) => s.scene.levels[0]!.rooms
const USER = { source: 'user' }
const flat = () => initEditor(smallFlat)
const wallId = (i: number) => smallFlat.levels[0]!.walls[i]!.id

describe('walls', () => {
  test('addWall takes the thickness it is given, marks it user and selects it', () => {
    const s = run(initEditor(emptyScene), {
      type: 'addWall',
      id: 'wall_new',
      a: [0, 0],
      b: [4, 0],
      thicknessM: 0.1,
    })
    expect(walls(s)).toEqual([
      expect.objectContaining({ a: [0, 0], b: [4, 0], thicknessM: 0.1, prov: USER, openings: [] }),
    ])
    expect(walls(s)[0]!.id).toBe('wall_new')
    expect(s.selection).toEqual({ kind: 'wall', id: walls(s)[0]!.id })
    expect(SceneSchema.safeParse(s.scene).success).toBe(true)
  })

  test('moveWallEnd moves one end and confirms the wall', () => {
    const s = run(flat(), { type: 'moveWallEnd', id: wallId(4), end: 'b', to: [5, 3.5] })
    expect(walls(s)[4]).toMatchObject({ a: [5, 0], b: [5, 3.5], prov: USER })
    const t = run(flat(), { type: 'moveWallEnd', id: wallId(4), end: 'a', to: [5, 0.5] })
    expect(walls(t)[4]).toMatchObject({ a: [5, 0.5], b: [5, 4] })
  })

  test('updateWall patches thickness and height', () => {
    const s = run(flat(), {
      type: 'updateWall',
      id: wallId(0),
      patch: { thicknessM: 0.3, heightM: 2.6 },
    })
    expect(walls(s)[0]).toMatchObject({ thicknessM: 0.3, heightM: 2.6, prov: USER })
  })

  test('deleteWall takes its openings along and drops a selection inside it', () => {
    const doorId = smallFlat.levels[0]!.walls[0]!.openings[0]!.id
    const picked = run(flat(), { type: 'select', selection: { kind: 'opening', id: doorId } })
    const s = run(picked, { type: 'deleteWall', id: wallId(0) })
    expect(walls(s)).toHaveLength(5)
    expect(s.selection).toBeNull()
  })

  test('unknown ids change nothing and leave no history', () => {
    const s = run(
      flat(),
      { type: 'deleteWall', id: 'nope' },
      { type: 'moveWallEnd', id: 'nope', end: 'a', to: [0, 0] },
      { type: 'updateWall', id: 'nope', patch: {} },
      { type: 'addOpening', id: 'opening_x', wallId: 'nope', kind: 'door', offsetM: 1 },
      { type: 'updateOpening', id: 'nope', patch: {} },
      { type: 'deleteOpening', id: 'nope' },
      { type: 'updateRoom', id: 'nope', patch: {} },
      { type: 'deleteRoom', id: 'nope' },
      { type: 'setMaterialColor', id: 'nope', colorHex: '#000000' },
      { type: 'assignPhoto', fileId: 'nope', roomId: null },
      { type: 'confirm', path: '/levels/0/walls/99/prov' },
    )
    expect(s.past).toHaveLength(0)
    expect(s.scene).toBe(smallFlat)
  })
})

describe('openings', () => {
  const addTo = (kind: 'door' | 'window' | 'opening') =>
    run(flat(), { type: 'addOpening', id: 'opening_new', wallId: wallId(1), kind, offsetM: 2 })
  const lastOf = (s: EditorState) => walls(s)[1]!.openings.at(-1)!

  test.each([
    ['door', { widthM: 0.8, heightM: 2.1, sillM: 0 }],
    ['window', { widthM: 1.2, heightM: 1.2, sillM: 0.9 }],
    ['opening', { widthM: 0.8, heightM: 2.1, sillM: 0 }],
  ] as const)('a new %s gets the defaults of section 3.6', (kind, expected) => {
    const s = addTo(kind)
    expect(lastOf(s)).toMatchObject({ type: kind, offsetM: 2, prov: USER, ...expected })
    expect(s.selection).toEqual({ kind: 'opening', id: lastOf(s).id })
    expect(SceneSchema.safeParse(s.scene).success).toBe(true)
  })

  test('update and delete', () => {
    const added = addTo('window')
    const id = lastOf(added).id
    const s = run(added, { type: 'updateOpening', id, patch: { widthM: 1.5, offsetM: 3 } })
    expect(lastOf(s)).toMatchObject({ widthM: 1.5, offsetM: 3, prov: USER })
    const gone = run(s, { type: 'deleteOpening', id })
    expect(walls(gone)[1]!.openings).toEqual(smallFlat.levels[0]!.walls[1]!.openings)
    expect(gone.selection).toBeNull()
  })
})

describe('rooms and photos', () => {
  const square: [number, number][] = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ]

  test('addRoom creates a user room and selects it', () => {
    const s = run(initEditor(emptyScene), { type: 'addRoom', id: 'room_new', polygon: square })
    expect(rooms(s)[0]).toMatchObject({
      polygon: square,
      type: 'other',
      name: '',
      prov: USER,
      labelProv: USER,
    })
    expect(s.selection).toEqual({ kind: 'room', id: rooms(s)[0]!.id })
    expect(SceneSchema.safeParse(s.scene).success).toBe(true)
  })

  test('updateRoom confirms what changed: label for name and type, outline for the polygon', () => {
    const id = rooms(flat())[0]!.id
    const named = run(flat(), { type: 'updateRoom', id, patch: { name: 'Salon', type: 'living' } })
    expect(rooms(named)[0]).toMatchObject({
      name: 'Salon',
      labelProv: USER,
      prov: smallFlat.levels[0]!.rooms[0]!.prov,
    })
    const moved = run(flat(), {
      type: 'updateRoom',
      id,
      patch: { polygon: square, floorMaterialId: 'mat_wall' },
    })
    expect(rooms(moved)[0]).toMatchObject({
      polygon: square,
      prov: USER,
      floorMaterialId: 'mat_wall',
    })
    expect(rooms(moved)[0]!.labelProv).toEqual(smallFlat.levels[0]!.rooms[0]!.labelProv)
  })

  test('deleteRoom sends its photos back to unassigned', () => {
    const id = rooms(flat())[0]!.id
    const s = run(flat(), { type: 'deleteRoom', id })
    expect(rooms(s)).toHaveLength(2)
    expect(s.scene.photos.map((p) => p.roomId)).toEqual([null, 'r_bed', 'r_bath'])
  })

  test('assignPhoto sets the room by hand', () => {
    const fileId = smallFlat.photos[2]!.fileId
    const s = run(flat(), { type: 'assignPhoto', fileId, roomId: 'r_living' })
    expect(s.scene.photos[2]).toMatchObject({ roomId: 'r_living', assignmentProv: USER })
    expect(run(s, { type: 'assignPhoto', fileId, roomId: null }).scene.photos[2]!.roomId).toBeNull()
  })
})

describe('tour, material, confirm', () => {
  test('setTourStart normalises the yaw and keeps the eye height', () => {
    const s = run(flat(), { type: 'setTourStart', position: [1, 1], yawDeg: -90 })
    expect(s.scene.tour.start).toEqual({
      position: [1, 1],
      yawDeg: 270,
      eyeHeightM: 1.6,
      prov: USER,
    })
  })

  test('setMaterialColor', () => {
    const s = run(flat(), { type: 'setMaterialColor', id: 'mat_wall', colorHex: '#112233' })
    expect(s.scene.materials[0]).toMatchObject({ colorHex: '#112233', prov: USER })
  })

  test('confirm turns the prov at the path into user (D-30), dropping its confidence', () => {
    const path = '/levels/0/walls/2/openings/1/prov'
    const s = run(flat(), { type: 'confirm', path })
    expect(s.scene.levels[0]!.walls[2]!.openings[1]!.prov).toEqual(USER)
    expect(smallFlat.levels[0]!.walls[2]!.openings[1]!.prov).toHaveProperty('confidence', 0.48)
    expect(SceneSchema.safeParse(s.scene).success).toBe(true)
  })

  test('confirm only touches provenance fields', () => {
    const s = run(
      flat(),
      { type: 'confirm', path: '/levels/0/walls/0/a' },
      { type: 'confirm', path: '/photos/2/assignmentProv' },
    )
    expect(s.scene.levels[0]!.walls[0]!.a).toEqual([0, 0])
    expect(s.scene.photos[2]!.assignmentProv).toEqual(USER)
    expect(s.past).toHaveLength(1)
  })
})

describe('setCalibration', () => {
  const doubled = {
    ...smallFlat.plan!.calibration,
    metersPerPx: smallFlat.plan!.calibration.metersPerPx * 2,
    method: 'reference',
    prov: USER,
    reference: { aPx: [0, 0], bPx: [10, 0], lengthM: 1 },
  } as const

  test('a new scale rescales what is already traced', () => {
    const s = run(flat(), { type: 'setCalibration', calibration: doubled as never })
    expect(walls(s)[0]!.b[0]).toBeCloseTo(16)
    expect(s.scene.plan!.calibration).toEqual(doubled)
    expect(SceneSchema.safeParse(s.scene).success).toBe(true)
  })

  test('same scale only swaps the calibration; no plan or out of range changes nothing', () => {
    const same = { ...smallFlat.plan!.calibration, prov: USER } as never
    const s = run(flat(), { type: 'setCalibration', calibration: same })
    expect(walls(s)[0]!.b).toEqual([8, 0])
    expect(s.scene.plan!.calibration.prov).toEqual(USER)
    const noPlan = run(initEditor({ ...smallFlat, plan: null }), {
      type: 'setCalibration',
      calibration: doubled as never,
    })
    expect(noPlan.past).toHaveLength(0)
    const huge = { ...doubled, metersPerPx: 9 } as never
    expect(run(flat(), { type: 'setCalibration', calibration: huge }).past).toHaveLength(0)
  })
})

describe('deleting and adding rooms keeps the draft consistent', () => {
  const living = smallFlat.levels[0]!.rooms[0]!.id
  const bath = smallFlat.levels[0]!.rooms[2]!.id
  const DEFAULT = { source: 'default' }

  test('photos of a deleted room go back to unassigned with a default provenance', () => {
    const s = run(flat(), { type: 'deleteRoom', id: living })
    expect(s.scene.photos[0]).toMatchObject({ roomId: null, assignmentProv: DEFAULT })
    expect(s.scene.photos[1]).toEqual(smallFlat.photos[1])
  })

  test('a tour start left outside every room moves to the centre of the largest one', () => {
    const s = run(flat(), { type: 'deleteRoom', id: living })
    expect(s.scene.tour.start).toEqual({
      ...smallFlat.tour.start,
      position: [6.5, 2.8],
      prov: DEFAULT,
    })
  })

  test('a tour start still inside a room stays where it is', () => {
    expect(run(flat(), { type: 'deleteRoom', id: bath }).scene.tour).toBe(smallFlat.tour)
  })

  test('with no room left the start stays: the backend cannot be satisfied then', () => {
    const only = {
      ...smallFlat,
      levels: [{ ...smallFlat.levels[0]!, rooms: [smallFlat.levels[0]!.rooms[0]!] }],
    }
    const s = run(initEditor(only), { type: 'deleteRoom', id: living })
    expect(s.scene.tour).toBe(only.tour)
  })

  test('adding the first room, or reshaping one, pulls the start into a room', () => {
    const added = run(
      initEditor(emptyScene),
      actions.addRoom(
        [
          [10, 10],
          [12, 10],
          [12, 12],
          [10, 12],
        ],
        {},
        'room_a',
      ),
    )
    expect(added.scene.tour.start).toMatchObject({ position: [11, 11], prov: DEFAULT })
    const around = run(added, { type: 'setTourStart', position: [10.5, 10.5], yawDeg: 0 })
    const grown = run(
      around,
      actions.addRoom(
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        {},
        'room_b',
      ),
    )
    expect(grown.scene.tour.start.position).toEqual([10.5, 10.5])
    const moved = run(around, {
      type: 'updateRoom',
      id: 'room_a',
      patch: {
        polygon: [
          [0, 0],
          [2, 0],
          [2, 2],
          [0, 2],
        ],
      },
    })
    expect(moved.scene.tour.start).toMatchObject({ position: [1, 1], prov: DEFAULT })
  })

  test('updating a room that does not exist changes nothing, not even the tour start', () => {
    const lost = run(flat(), { type: 'setTourStart', position: [50, 50], yawDeg: 0 })
    const polygon: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ]
    expect(editorReducer(lost, { type: 'updateRoom', id: 'r_ghost', patch: { polygon } })).toBe(
      lost,
    )
  })

  test('assigning a photo to a room that does not exist changes nothing', () => {
    const state = flat()
    const fileId = smallFlat.photos[2]!.fileId
    expect(editorReducer(state, { type: 'assignPhoto', fileId, roomId: 'r_ghost' })).toBe(state)
  })
})

describe('setCalibration refuses what the backend would', () => {
  const cal = cleanFlat.plan!.calibration
  const reference: NonNullable<Calibration['reference']> = { aPx: [0, 0], bPx: [10, 0], lengthM: 1 }

  test('a calibration with the wrong provenance for its method changes nothing', () => {
    const state = initEditor(cleanFlat)
    const wrong = { ...cal, method: 'assumed' } as const
    expect(editorReducer(state, { type: 'setCalibration', calibration: wrong })).toBe(state)
    const same = { ...cal, method: 'reference', reference, prov: { source: 'default' } } as const
    expect(editorReducer(state, { type: 'setCalibration', calibration: same })).toBe(state)
  })

  test('confirming an assumed calibration does nothing', () => {
    const plan = cleanFlat.plan!
    const assumed = {
      ...cleanFlat,
      plan: { ...plan, calibration: { ...cal, method: 'assumed', prov: { source: 'default' } } },
    } as Scene
    const state = initEditor(assumed)
    expect(editorReducer(state, { type: 'confirm', path: '/plan/calibration/prov' })).toBe(state)
  })
})

describe('history', () => {
  const move = (x: number): EditorAction => ({
    type: 'moveWallEnd',
    id: wallId(4),
    end: 'b',
    to: [5, x],
  })

  test('undo and redo walk the history and restore the scene object', () => {
    const edited = run(flat(), move(3))
    const undone = run(edited, { type: 'undo' })
    expect(undone.scene).toBe(smallFlat)
    expect(undone.future).toHaveLength(1)
    expect(run(undone, { type: 'redo' }).scene).toBe(edited.scene)
  })

  test('undo and redo at the ends do nothing', () => {
    const s = flat()
    expect(run(s, { type: 'undo' })).toBe(s)
    expect(run(s, { type: 'redo' })).toBe(s)
  })

  test('a new edit clears the redo stack', () => {
    const s = run(flat(), move(3), { type: 'undo' }, move(2))
    expect(s.future).toHaveLength(0)
  })

  test('an action that leaves the scene as it was is not a step', () => {
    const s = run(
      initEditor(cleanFlat),
      move(4),
      { type: 'deleteRoom', id: 'nope' },
      { type: 'select', selection: { kind: 'wall', id: wallId(0) } },
    )
    expect(s.past).toHaveLength(0)
    expect(s.selection).toEqual({ kind: 'wall', id: wallId(0) })
  })

  test('keeps the last 100 steps', () => {
    let s = flat()
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) s = run(s, move(1 + i / 1000))
    expect(s.past).toHaveLength(HISTORY_LIMIT)
  })

  test('undo drops a selection that no longer exists', () => {
    const added = run(initEditor(cleanFlat), {
      type: 'addWall',
      id: 'wall_new',
      a: [0, 0],
      b: [1, 0],
      thicknessM: 0.1,
    })
    expect(run(added, { type: 'undo' }).selection).toBeNull()
  })

  test('select accepts every kind and null', () => {
    const photo = { kind: 'photo', id: smallFlat.photos[0]!.fileId } as const
    expect(run(flat(), { type: 'select', selection: photo }).selection).toEqual(photo)
    expect(
      run(flat(), { type: 'select', selection: { kind: 'start', id: 'start' } }).selection,
    ).toEqual({ kind: 'start', id: 'start' })
    expect(
      run(flat(), { type: 'select', selection: { kind: 'room', id: 'gone' } }).selection,
    ).toBeNull()
  })
})

describe('no-ops are found by reference', () => {
  const wall4 = cleanFlat.levels[0]!.walls[4]!
  test.each<[string, EditorAction]>([
    ['moving an end to where it is', { type: 'moveWallEnd', id: wall4.id, end: 'b', to: [5, 4] }],
    [
      'patching with what is there',
      { type: 'updateWall', id: wall4.id, patch: { thicknessM: wall4.thicknessM } },
    ],
    ['confirming what is confirmed', { type: 'confirm', path: '/levels/0/walls/4/prov' }],
    ['unknown ids', { type: 'deleteWall', id: 'nope' }],
    ['selecting what is selected', { type: 'select', selection: null }],
  ])('%s returns the very same state', (_name, action) => {
    const state = initEditor(cleanFlat)
    expect(editorReducer(state, action)).toBe(state)
  })

  test('does not serialise the scene to compare it', () => {
    const spy = vi.spyOn(JSON, 'stringify')
    run(flat(), { type: 'moveWallEnd', id: wallId(4), end: 'b', to: [5, 3] })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  test('selecting the same thing again returns the same state', () => {
    const picked = run(flat(), { type: 'select', selection: { kind: 'wall', id: wallId(0) } })
    expect(
      editorReducer(picked, { type: 'select', selection: { kind: 'wall', id: wallId(0) } }),
    ).toBe(picked)
  })
})

describe('gestures', () => {
  const drag = (x: number): EditorAction => ({
    type: 'moveWallEnd',
    id: wallId(4),
    end: 'b',
    to: [5, x],
  })

  test('a whole drag is one undo step', () => {
    const dragged = run(flat(), { type: 'beginGesture' }, drag(3.9), drag(3.5), drag(3), {
      type: 'endGesture',
    })
    expect(dragged.past).toHaveLength(1)
    expect(dragged.gesture).toBeNull()
    expect(walls(dragged)[4]!.b).toEqual([5, 3])
    expect(run(dragged, { type: 'undo' }).scene).toBe(smallFlat)
  })

  test('the drag shows on screen at every move', () => {
    const mid = run(flat(), { type: 'beginGesture' }, drag(3.9), drag(3.5))
    expect(walls(mid)[4]!.b).toEqual([5, 3.5])
    expect(mid.past).toHaveLength(0)
  })

  test('a gesture that changed nothing leaves no step', () => {
    expect(run(flat(), { type: 'beginGesture' }, { type: 'endGesture' }).past).toHaveLength(0)
    const clean = initEditor(cleanFlat)
    const same: EditorAction = {
      type: 'moveWallEnd',
      id: cleanFlat.levels[0]!.walls[4]!.id,
      end: 'b',
      to: [5, 4],
    }
    expect(run(clean, { type: 'beginGesture' }, same, { type: 'endGesture' }).past).toHaveLength(0)
  })

  test('undo and redo wait for the gesture to end; a stray end is ignored', () => {
    const open = run(flat(), { type: 'beginGesture' }, drag(3))
    expect(run(open, { type: 'undo' })).toBe(open)
    expect(run(open, { type: 'redo' })).toBe(open)
    const idle = flat()
    expect(run(idle, { type: 'endGesture' })).toBe(idle)
  })

  test('a begin with a gesture still open closes the first one as its own step', () => {
    const first = run(flat(), { type: 'beginGesture' }, drag(3))
    const second = run(first, { type: 'beginGesture' })
    expect(second.past).toEqual([smallFlat])
    expect(second.gesture).toBe(second.scene)
    const done = run(second, drag(2), { type: 'endGesture' })
    expect(done.past).toHaveLength(2)
    expect(run(done, { type: 'undo' }).scene.levels[0]!.walls[4]!.b).toEqual([5, 3])
    expect(run(first, { type: 'beginGesture' }).gesture).not.toBeNull()
  })

  test('cancelGesture goes back to where the gesture began, leaving no step', () => {
    const mid = run(flat(), { type: 'beginGesture' }, drag(3), drag(2))
    const cancelled = run(mid, { type: 'cancelGesture' })
    expect(cancelled.scene).toBe(smallFlat)
    expect(cancelled.gesture).toBeNull()
    expect(cancelled.past).toHaveLength(0)
    expect(run(cancelled, { type: 'undo' })).toBe(cancelled)
  })

  test('cancelGesture keeps the redo stack and does nothing without a gesture', () => {
    const undone = run(flat(), drag(3), { type: 'undo' })
    const cancelled = run(undone, { type: 'beginGesture' }, drag(1), { type: 'cancelGesture' })
    expect(cancelled.future).toHaveLength(1)
    expect(run(cancelled, { type: 'redo' }).scene.levels[0]!.walls[4]!.b).toEqual([5, 3])
    const idle = flat()
    expect(run(idle, { type: 'cancelGesture' })).toBe(idle)
  })

  test('cancelGesture drops a selection that only existed during the gesture', () => {
    const opened = run(
      flat(),
      { type: 'beginGesture' },
      actions.addWall([0, 0], [1, 0], 0.2, 'wall_tmp'),
    )
    expect(opened.selection).toEqual({ kind: 'wall', id: 'wall_tmp' })
    expect(run(opened, { type: 'cancelGesture' }).selection).toBeNull()
  })

  test('a drag clears the redo stack when it ends', () => {
    const undone = run(flat(), drag(3), { type: 'undo' })
    const dragged = run(undone, { type: 'beginGesture' }, drag(2), { type: 'endGesture' })
    expect(dragged.future).toHaveLength(0)
  })
})

describe('actions', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('build creating actions with ids the schema accepts, outside the reducer', () => {
    const wall = actions.addWall([0, 0], [1, 0], 0.2)
    const opening = actions.addOpening('wall_a', 'door', 1)
    const room = actions.addRoom([
      [0, 0],
      [1, 0],
      [1, 1],
    ])
    expect(wall).toMatchObject({ type: 'addWall', a: [0, 0], b: [1, 0], thicknessM: 0.2 })
    expect(opening).toMatchObject({
      type: 'addOpening',
      wallId: 'wall_a',
      kind: 'door',
      offsetM: 1,
    })
    expect(room).toMatchObject({ type: 'addRoom', name: '', roomType: 'other' })
    const scene = [wall, opening, room].reduce(editorReducer, initEditor(emptyScene)).scene
    expect(scene.levels[0]!.walls[0]!.id).toMatch(/^wall_[0-9a-f-]{36}$/)
    expect(actions.addWall([0, 0], [1, 0], 0.2)).not.toEqual(wall)
  })

  test('take the id as a last argument for tests', () => {
    expect(actions.addWall([0, 0], [1, 0], 0.2, 'wall_fixed')).toMatchObject({ id: 'wall_fixed' })
    expect(
      actions.addRoom(
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        { name: 'Hall', roomType: 'hallway' },
        'room_fixed',
      ),
    ).toMatchObject({ id: 'room_fixed', name: 'Hall', roomType: 'hallway' })
  })

  test('still make valid ids where crypto.randomUUID does not exist', () => {
    vi.stubGlobal('crypto', {})
    const { id } = actions.addWall([0, 0], [1, 0], 0.2)
    expect(id).toMatch(/^wall_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  test('confirmAll confirms several data as one undo step', () => {
    const paths = ['/levels/0/rooms/1/prov', '/levels/0/rooms/1/labelProv']
    const s = run(flat(), { type: 'confirmAll', paths })
    expect(rooms(s)[1]!.prov).toEqual(USER)
    expect(rooms(s)[1]!.labelProv).toEqual(USER)
    expect(s.past).toHaveLength(1)
    expect(run(s, { type: 'undo' }).scene).toBe(smallFlat)
  })

  test('confirmAll with nothing to confirm leaves the state alone', () => {
    const s = flat()
    expect(editorReducer(s, { type: 'confirmAll', paths: [] })).toBe(s)
    expect(editorReducer(s, { type: 'confirmAll', paths: ['/levels/0/walls/99/prov'] })).toBe(s)
  })
})
