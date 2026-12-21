import { describe, expect, test } from 'vitest'
import { emptyScene, smallFlat } from './test-scene'
import { itemKey, planItems } from './plan-items'

describe('planItems', () => {
  const items = planItems(smallFlat)

  test('rooms first, then each wall followed by its openings', () => {
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      'room:r_living',
      'room:r_bed',
      'room:r_bath',
      'wall:w_s',
      'opening:o_entry',
      'wall:w_e',
      'wall:w_n',
      'opening:o_win_living',
      'opening:o_win_bed',
      'wall:w_w',
      'wall:w_i1',
      'opening:o_door_bath',
      'opening:o_door_bed',
      'wall:w_i2',
      `photo:${smallFlat.photos[0]!.fileId}`,
      `photo:${smallFlat.photos[1]!.fileId}`,
      `photo:${smallFlat.photos[2]!.fileId}`,
      'start:start',
    ])
  })

  test('labels say what and how big, in plain text', () => {
    const label = (id: string) => items.find((i) => i.id === id)!.label
    expect(label('r_living')).toBe('Room Salón-cocina, 20.0 m²')
    expect(label('w_s')).toBe('Wall 1, 8.00 m')
    expect(label('w_i2')).toBe('Wall 6, 3.00 m')
    expect(label('o_entry')).toBe('Door on wall 1, 0.90 m wide')
    expect(label('o_win_bed')).toBe('Window on wall 3, 1.20 m wide')
  })

  test('photos and the tour start are elements too, with their room', () => {
    const label = (id: string) => items.find((i) => i.id === id)!.label
    expect(label(smallFlat.photos[0]!.fileId)).toBe('Photo 1, in Salón-cocina')
    expect(label(smallFlat.photos[2]!.fileId)).toBe('Photo 3, in Baño, no position on the plan')
    expect(label('start')).toBe('Tour start')
  })

  test('an unnamed room and an open gap still read well', () => {
    const scene = structuredClone(smallFlat)
    scene.levels[0]!.rooms[0]!.name = ''
    scene.levels[0]!.walls[0]!.openings[0]!.type = 'opening'
    const [room] = planItems(scene)
    expect(room!.label).toBe('Living kitchen, 20.0 m²')
    expect(planItems(scene).find((i) => i.id === 'o_entry')!.label).toBe(
      'Opening on wall 1, 0.90 m wide',
    )
  })

  test('unnamed rooms: their type, numbered when repeated, Room N when other', () => {
    const scene = structuredClone(smallFlat)
    const rooms = scene.levels[0]!.rooms
    rooms.forEach((r) => (r.name = ''))
    rooms[2]!.type = 'bedroom'
    const label = (id: string) => planItems(scene).find((i) => i.id === id)!.label
    expect(label('r_bed')).toMatch(/^Bedroom 1, \d+\.\d m²$/)
    expect(label('r_bath')).toMatch(/^Bedroom 2, /)
    rooms[2]!.type = 'other'
    expect(label('r_bath')).toMatch(/^Room 3, /)
    expect(label(scene.photos[2]!.fileId)).toMatch(/^Photo 3, in Room 3/)
  })

  test('has only the tour start for an empty scene', () => {
    expect(planItems(emptyScene)).toEqual([{ kind: 'start', id: 'start', label: 'Tour start' }])
  })
})

test('itemKey is unique per kind and id', () => {
  expect(itemKey({ kind: 'wall', id: 'a' })).not.toBe(itemKey({ kind: 'room', id: 'a' }))
})
