import { describe, expect, test } from 'vitest'
import { Scene as SceneSchema } from '../scene/schema'
import { editorReducer, initEditor, type EditorAction } from './editor'
import { smallFlat } from './test-scene'

const run = (...list: EditorAction[]) => list.reduce(editorReducer, initEditor(smallFlat))
const wallId = smallFlat.levels[0]!.walls[4]!.id

describe('moveWall', () => {
  test('sets both ends, confirms the wall and is one history step', () => {
    const s = run({ type: 'moveWall', id: wallId, a: [5, 0.5], b: [5, 4.5] })
    expect(s.scene.levels[0]!.walls[4]).toMatchObject({
      a: [5, 0.5],
      b: [5, 4.5],
      prov: { source: 'user' },
    })
    expect(s.past).toHaveLength(1)
    expect(SceneSchema.safeParse(s.scene).success).toBe(true)
  })

  test('does nothing for an unknown id or the same ends', () => {
    const wall = smallFlat.levels[0]!.walls[4]!
    expect(run({ type: 'moveWall', id: 'nope', a: [0, 0], b: [1, 1] }).past).toHaveLength(0)
    expect(run({ type: 'moveWall', id: wallId, a: wall.a, b: wall.b }).past).toHaveLength(0)
  })
})

describe('setLevelHeight', () => {
  test('changes the wall height of the level and confirms it', () => {
    const s = run({ type: 'setLevelHeight', heightM: 2.7 })
    expect(s.scene.levels[0]).toMatchObject({ heightM: 2.7, heightProv: { source: 'user' } })
    expect(s.past).toHaveLength(1)
  })

  test('the same height again is not another history step', () => {
    const same = { type: 'setLevelHeight', heightM: 2.7 } as const
    expect(run(same, same).past).toHaveLength(1)
  })
})
