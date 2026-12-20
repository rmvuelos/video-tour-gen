import { describe, expect, it } from 'vitest'
import { actions, editorReducer, initEditor, type EditorAction } from './editor'
import type { PhotoHints } from './photo-hints'
import { emptyScene } from './test-scene'
import { smallFlat } from './test-scene'

const [A] = smallFlat.photos.map((p) => p.fileId) as [string, string, string]
const SQUARE: [number, number][] = [
  [0, 0],
  [3, 0],
  [3, 3],
  [0, 3],
]
const KITCHEN = { kitchen: 'k1', other: 'o1' }
const HINTS: PhotoHints = { [A]: { type: 'kitchen', confidence: 0.82 } }

/** A scene with one photo nobody assigned, and the editor that knows what the classifier saw. */
const scene = {
  ...emptyScene,
  photos: [{ fileId: A, roomId: null, assignmentProv: { source: 'default' } }],
} as const
const start = (hints: PhotoHints = HINTS) =>
  initEditor({ ...scene, photos: [...scene.photos] }, hints)
const run = (state = start(), ...list: EditorAction[]) => list.reduce(editorReducer, state)
const photo = (state: ReturnType<typeof start>) => state.scene.photos[0]!
const addKitchen = actions.addRoom(
  SQUARE,
  { name: 'Kitchen', roomType: 'kitchen' },
  KITCHEN.kitchen,
)

describe('photo hints in the editor', () => {
  it('assigns the photo when a room of its type is added, as one undo step with the room', () => {
    const state = run(start(), addKitchen)
    expect(photo(state)).toMatchObject({
      roomId: KITCHEN.kitchen,
      assignmentProv: { source: 'estimated', confidence: 0.82, method: 'siglip2' },
    })
    expect(state.past).toHaveLength(1)
    const undone = run(state, { type: 'undo' })
    expect(undone.scene.levels[0]!.rooms).toHaveLength(0)
    expect(photo(undone)).toMatchObject({ roomId: null, assignmentProv: { source: 'default' } })
  })

  it('does nothing without hints, or when the new room is of another type', () => {
    expect(photo(run(start({}), addKitchen)).roomId).toBeNull()
    const other = actions.addRoom(SQUARE, { roomType: 'bedroom' }, KITCHEN.other)
    expect(photo(run(start(), other)).roomId).toBeNull()
  })

  it('assigns it when a room changes to the type of the photo, and not for a rename', () => {
    const other = actions.addRoom(SQUARE, { roomType: 'other' }, KITCHEN.other)
    const added = run(start(), other)
    const renamed = run(added, { type: 'updateRoom', id: KITCHEN.other, patch: { name: 'Cocina' } })
    expect(photo(renamed).roomId).toBeNull()
    const changed = run(renamed, {
      type: 'updateRoom',
      id: KITCHEN.other,
      patch: { type: 'kitchen' },
    })
    expect(photo(changed)).toMatchObject({ roomId: KITCHEN.other })
    expect(changed.past).toHaveLength(added.past.length + 2)
    expect(photo(run(changed, { type: 'undo' })).roomId).toBeNull()
  })

  it('keeps the photo in the first room, and gives it to the next one when that room goes', () => {
    const second = actions.addRoom(SQUARE, { roomType: 'kitchen' }, 'k2')
    const both = run(start(), addKitchen, second)
    expect(photo(both).roomId).toBe(KITCHEN.kitchen) // it was alone when it came
    const freed = run(both, { type: 'deleteRoom', id: KITCHEN.kitchen })
    expect(photo(freed).roomId).toBe('k2')
  })

  it('frees the photo with the deleted room and undo brings back both', () => {
    const assigned = run(start(), addKitchen)
    const deleted = run(assigned, { type: 'deleteRoom', id: KITCHEN.kitchen })
    expect(photo(deleted)).toMatchObject({ roomId: null, assignmentProv: { source: 'default' } })
    expect(photo(run(deleted, { type: 'undo' })).roomId).toBe(KITCHEN.kitchen)
  })

  it('never overrides a photo the person assigned, nor one they left without a room', () => {
    const bedroom = actions.addRoom(SQUARE, { roomType: 'bedroom' }, 'b1')
    const assigned = run(start(), bedroom, { type: 'assignPhoto', fileId: A, roomId: 'b1' })
    expect(photo(assigned).assignmentProv).toEqual({ source: 'user' })
    expect(photo(run(assigned, addKitchen))).toMatchObject({ roomId: 'b1' })
    const none = run(start(), { type: 'assignPhoto', fileId: A, roomId: null }, addKitchen)
    expect(photo(none)).toMatchObject({ roomId: null, assignmentProv: { source: 'user' } })
  })

  it('keeps a locked editor as it is', () => {
    const locked = run(start(), { type: 'setLocked', locked: true }, addKitchen)
    expect(photo(locked).roomId).toBeNull()
  })
})
