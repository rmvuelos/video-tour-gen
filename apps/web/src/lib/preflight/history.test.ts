import { describe, expect, test } from 'vitest'
import { editorReducer, initEditor, type EditorAction } from './editor'
import { describeChange } from './history'
import { smallFlat } from './test-scene'

const run = (...list: EditorAction[]) => list.reduce(editorReducer, initEditor(smallFlat)).scene
const south = smallFlat.levels[0]!.walls[0]!
const bath = smallFlat.levels[0]!.rooms[0]!

describe('describeChange', () => {
  test('names what a step did to the walls, openings and rooms', () => {
    expect(describeChange(smallFlat, run({ type: 'deleteWall', id: south.id }))).toBe(
      'wall deleted',
    )
    expect(describeChange(smallFlat, run({ type: 'deleteRoom', id: bath.id }))).toBe('room deleted')
    expect(
      describeChange(smallFlat, run({ type: 'moveWall', id: south.id, a: [0, 0.5], b: [8, 0.5] })),
    ).toBe('wall edited')
    expect(
      describeChange(smallFlat, run({ type: 'deleteOpening', id: south.openings[0]!.id })),
    ).toBe('opening deleted')
  })

  test('reads a step the other way round as its opposite', () => {
    const without = run({ type: 'deleteWall', id: south.id })
    expect(describeChange(without, smallFlat)).toBe('wall added')
  })

  test('names the tour start, the wall height and anything else', () => {
    expect(
      describeChange(
        smallFlat,
        run({ type: 'setTourStart', position: [3, 2], yawDeg: smallFlat.tour.start.yawDeg + 1 }),
      ),
    ).toBe('tour start changed')
    expect(describeChange(smallFlat, run({ type: 'setLevelHeight', heightM: 2.9 }))).toBe(
      'wall height changed',
    )
    expect(describeChange(smallFlat, smallFlat)).toBe('change')
  })
})

describe('select', () => {
  test('closes an open gesture, so what was dragged stays one undo step', () => {
    const state = [
      { type: 'beginGesture' },
      { type: 'moveWall', id: south.id, a: [0, 0.5], b: [8, 0.5] },
      { type: 'select', selection: null },
    ].reduce((s, a) => editorReducer(s, a as EditorAction), initEditor(smallFlat))
    expect(state.gesture).toBeNull()
    expect(state.past).toHaveLength(1)
  })
})

test('a new scale is one change, even though it rescales the walls', () => {
  const plan = smallFlat.plan!
  const after = {
    ...smallFlat,
    plan: { ...plan, calibration: { ...plan.calibration, metersPerPx: 0.005 } },
  }
  expect(describeChange(smallFlat, after)).toBe('scale changed')
})

test('confirming a datum is a change of its own, not an edit of the wall', () => {
  expect(describeChange(smallFlat, run({ type: 'confirm', path: '/levels/0/walls/0/prov' }))).toBe(
    'confirmed',
  )
  expect(
    describeChange(smallFlat, run({ type: 'confirm', path: '/photos/2/assignmentProv' })),
  ).toBe('confirmed')
})

test('moving a photo to another room is named, and a room deleted wins over it', () => {
  const [photo] = smallFlat.photos
  const moved = run({ type: 'assignPhoto', fileId: photo!.fileId, roomId: null })
  expect(describeChange(smallFlat, moved)).toBe('photo assignment changed')
  expect(describeChange(smallFlat, run({ type: 'deleteRoom', id: bath.id }))).toBe('room deleted')
})
