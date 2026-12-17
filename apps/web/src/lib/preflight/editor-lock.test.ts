import { describe, expect, test } from 'vitest'
import { editorReducer, initEditor, type EditorAction } from './editor'
import { smallFlat } from './test-scene'

const run = (...list: EditorAction[]) => list.reduce(editorReducer, initEditor(smallFlat))
const wallId = smallFlat.levels[0]!.walls[0]!.id

describe('a locked editor (read-only)', () => {
  test('starts unlocked', () => {
    expect(initEditor(smallFlat).locked).toBe(false)
  })

  test('refuses every edit, the history and the gestures, and keeps the same state', () => {
    const locked = run({ type: 'setLocked', locked: true })
    for (const action of [
      { type: 'deleteWall', id: wallId },
      { type: 'setLevelHeight', heightM: 3 },
      { type: 'beginGesture' },
      { type: 'undo' },
      { type: 'redo' },
    ] satisfies EditorAction[]) {
      expect(editorReducer(locked, action)).toBe(locked)
    }
  })

  test('still selects, so the person can look at things', () => {
    const s = run(
      { type: 'setLocked', locked: true },
      { type: 'select', selection: { kind: 'wall', id: wallId } },
    )
    expect(s.selection).toEqual({ kind: 'wall', id: wallId })
  })

  test('edits again once unlocked, with the history it had', () => {
    const s = run(
      { type: 'setLevelHeight', heightM: 2.7 },
      { type: 'setLocked', locked: true },
      { type: 'setLevelHeight', heightM: 3 },
      { type: 'setLocked', locked: false },
      { type: 'undo' },
    )
    expect(s.scene.levels[0]!.heightM).toBe(smallFlat.levels[0]!.heightM)
  })
})
