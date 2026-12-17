import { describe, expect, test } from 'vitest'
import { editorReducer, initEditor } from './editor'
import { freeOffset, placeOpening } from './openings'
import { smallFlat } from './test-scene'

const south = smallFlat.levels[0]!.walls[0]! // (0,0)-(8,0), 0.2 thick, a door at 2.0 (0.9 wide)

describe('placeOpening', () => {
  test('puts the opening where the pointer is, along the wall under it', () => {
    expect(placeOpening(smallFlat, [6.5, 0.05], 0.1, 'door')).toEqual({
      ok: true,
      wallId: south.id,
      offsetM: 6.5,
    })
  })

  test('slides it in so that it does not stick out of the end of the wall', () => {
    expect(placeOpening(smallFlat, [7.9, 0], 0.1, 'window')).toMatchObject({
      ok: true,
      offsetM: 7.4, // 8 - 1.2 / 2
    })
  })

  test('says so when the click is not on a wall', () => {
    expect(placeOpening(smallFlat, [4, 2], 0.1, 'door')).toEqual({
      ok: false,
      message: 'Click on a wall to place a door',
    })
    expect(placeOpening(smallFlat, [4, 2], 0.1, 'window')).toMatchObject({
      message: 'Click on a wall to place a window',
    })
  })

  test('refuses a spot taken by another opening and a wall that is too short', () => {
    expect(placeOpening(smallFlat, [2.2, 0], 0.1, 'door')).toEqual({
      ok: false,
      message: 'No room for a door there',
    })
    const short = {
      ...smallFlat,
      levels: [
        {
          ...smallFlat.levels[0]!,
          walls: [{ ...south, b: [0.5, 0] as [number, number], openings: [] }],
        },
      ],
    }
    expect(placeOpening(short, [0.25, 0], 0.1, 'door')).toMatchObject({ ok: false })
  })
})

describe('freeOffset', () => {
  test('is the middle of an empty wall', () => {
    const east = smallFlat.levels[0]!.walls[1]!
    expect(freeOffset(smallFlat, east.id, 'window')).toBe(2)
  })

  test('goes to the nearest free place when the middle is taken', () => {
    const offset = freeOffset(smallFlat, south.id, 'door')
    expect(offset).not.toBeNull()
    const added = editorReducer(initEditor(smallFlat), {
      type: 'addOpening',
      id: 'opening_x',
      wallId: south.id,
      kind: 'door',
      offsetM: offset!,
    })
    expect(added.scene.levels[0]!.walls[0]!.openings).toHaveLength(2)
  })

  test('is null for an unknown wall or one that has no room left', () => {
    expect(freeOffset(smallFlat, 'nope', 'door')).toBeNull()
    const tiny = {
      ...smallFlat,
      levels: [
        {
          ...smallFlat.levels[0]!,
          walls: [{ ...south, b: [0.5, 0] as [number, number], openings: [] }],
        },
      ],
    }
    expect(freeOffset(tiny, south.id, 'door')).toBeNull()
  })
})
