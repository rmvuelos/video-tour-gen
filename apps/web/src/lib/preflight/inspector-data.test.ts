import { describe, expect, test } from 'vitest'
import { Scene } from '../scene/schema'
import {
  areaSummary,
  describePath,
  describeSelection,
  locate,
  photosSummary,
  scaleSummary,
} from './inspector-data'
import { cleanFlat, emptyScene, smallFlat } from './test-scene'

const withPlan = (patch: object): Scene => {
  const plan = smallFlat.plan!
  return Scene.parse({
    ...smallFlat,
    plan: { ...plan, calibration: { ...plan.calibration, ...patch } },
  })
}

describe('scaleSummary', () => {
  test('says how many pixels a metre is and where the scale came from', () => {
    expect(scaleSummary(smallFlat)).toEqual({ set: true, text: '1 m = 250 px · from area' })
    const dimension = withPlan({
      method: 'dimension',
      reference: { aPx: [0, 0], bPx: [250, 0], lengthM: 1 },
      prov: { source: 'user' },
    })
    expect(scaleSummary(dimension).text).toBe('1 m = 250 px · from dimension')
  })
  test('is missing without a plan or with an assumed scale', () => {
    expect(scaleSummary({ ...smallFlat, plan: null }).set).toBe(false)
    expect(scaleSummary(withPlan({ method: 'assumed', prov: { source: 'default' } })).set).toBe(
      false,
    )
  })
})

describe('areaSummary', () => {
  test('adds up the rooms against what was declared, with its kind', () => {
    expect(areaSummary(smallFlat, 32)).toEqual({ text: '32.0 m² of 32 m² (usable)', warn: false })
  })
  test('warns when they differ by more than 10 percent', () => {
    expect(areaSummary(smallFlat, 40)).toEqual({ text: '32.0 m² of 40 m² (usable)', warn: true })
    expect(areaSummary(smallFlat, 35).warn).toBe(false)
  })
  test('says built when the declared area is the built one', () => {
    const built = withPlan({ areaKind: 'built' })
    expect(areaSummary(built, 32).text).toBe('32.0 m² of 32 m² (built)')
  })
  test('shows only the sum when nothing was declared', () => {
    expect(areaSummary(smallFlat, undefined)).toEqual({ text: '32.0 m²', warn: false })
  })
  test('no rooms is zero, and a declared area is then a mismatch', () => {
    expect(areaSummary(emptyScene, undefined).text).toBe('0.0 m²')
    expect(areaSummary(emptyScene, 20).warn).toBe(true)
  })
})

test('photosSummary counts the photos with a room', () => {
  expect(photosSummary(smallFlat)).toEqual({ assigned: 3, total: 3 })
  const scene = structuredClone(smallFlat)
  scene.photos[1]!.roomId = null
  expect(photosSummary(scene)).toEqual({ assigned: 2, total: 3 })
  expect(photosSummary(emptyScene)).toEqual({ assigned: 0, total: 0 })
})

describe('describePath', () => {
  const name = (path: string) => describePath(smallFlat, path)
  test('names the thing each provenance path belongs to', () => {
    expect(name('/plan/calibration/prov')).toBe('Scale')
    expect(name('/levels/0/heightProv')).toBe('Wall height')
    expect(name('/levels/0/walls/2/prov')).toBe('Wall 3')
    expect(name('/levels/0/walls/2/openings/1/prov')).toBe('Window on wall 3')
    expect(name('/levels/0/rooms/1/prov')).toBe('Room Dormitorio')
    expect(name('/levels/0/rooms/1/labelProv')).toBe('Name of room Dormitorio')
    expect(name('/materials/1/prov')).toBe('Material Madera')
    expect(name('/photos/2/assignmentProv')).toBe('Room of photo 3')
    expect(name('/photos/0/pose/prov')).toBe('Position of photo 1')
    expect(name('/tour/start/prov')).toBe('Tour start')
  })
  test('falls back to the path itself', () => {
    expect(name('/nothing/here')).toBe('/nothing/here')
    expect(name('/levels/0/walls/99/prov')).toBe('/levels/0/walls/99/prov')
  })
})

describe('locate', () => {
  test('a wall: selected, centred on its middle', () => {
    expect(locate(smallFlat, '/levels/0/walls/1/prov')).toEqual({
      selection: { kind: 'wall', id: 'w_e' },
      point: [8, 2],
    })
  })
  test('an opening: selected, centred where it sits on its wall', () => {
    expect(locate(smallFlat, '/levels/0/walls/2/openings/1/prov')).toEqual({
      selection: { kind: 'opening', id: 'o_win_bed' },
      point: [6.5, 4], // north wall runs from (8,4) to (0,4): 1.5 m along is x = 6.5
    })
  })
  test('a room, by either of its provenances', () => {
    const room = locate(smallFlat, '/levels/0/rooms/1/labelProv')!
    expect(room.selection).toEqual({ kind: 'room', id: 'r_bed' })
    expect(room.point![0]).toBeCloseTo(6.5, 6)
    expect(locate(smallFlat, '/levels/0/rooms/1/prov')!.selection).toEqual(room.selection)
  })
  test('a photo pose and the tour start', () => {
    expect(locate(smallFlat, '/photos/0/pose/prov')).toEqual({
      selection: { kind: 'photo', id: smallFlat.photos[0]!.fileId },
      point: [0.6, 0.6],
    })
    expect(locate(smallFlat, '/tour/start/prov')).toEqual({
      selection: { kind: 'start', id: 'start' },
      point: [2.5, 2],
    })
  })
  test('a photo without a pose is selected without a place', () => {
    expect(locate(smallFlat, '/photos/2/assignmentProv')).toEqual({
      selection: { kind: 'photo', id: smallFlat.photos[2]!.fileId },
      point: null,
    })
  })
  test('data without a place on the canvas has nowhere to go', () => {
    expect(locate(smallFlat, '/plan/calibration/prov')).toBeNull()
    expect(locate(smallFlat, '/levels/0/heightProv')).toBeNull()
    expect(locate(smallFlat, '/materials/0/prov')).toBeNull()
    expect(locate(smallFlat, '/levels/0/walls/99/prov')).toBeNull()
    expect(locate(smallFlat, '/levels/0/walls/0/openings/9/prov')).toBeNull()
  })
})

describe('describeSelection', () => {
  const rows = (selection: Parameters<typeof describeSelection>[1]) =>
    Object.fromEntries(describeSelection(smallFlat, selection)!.rows)
  test('nothing selected, nothing to describe', () => {
    expect(describeSelection(smallFlat, null)).toBeNull()
    expect(describeSelection(smallFlat, { kind: 'wall', id: 'gone' })).toBeNull()
  })
  test('a wall', () => {
    const d = describeSelection(smallFlat, { kind: 'wall', id: 'w_s' })!
    expect(d.title).toBe('Wall')
    expect(rows({ kind: 'wall', id: 'w_s' })).toEqual({
      Length: '8.00 m',
      Thickness: '0.20 m',
      Height: '2.50 m',
      Source: 'Detected, 93 % sure',
    })
  })
  test('a wall with its own height says so', () => {
    const scene = structuredClone(smallFlat)
    scene.levels[0]!.walls[0]!.heightM = 3
    expect(
      Object.fromEntries(describeSelection(scene, { kind: 'wall', id: 'w_s' })!.rows).Height,
    ).toBe('3.00 m')
  })
  test('an opening, titled by its type', () => {
    expect(describeSelection(smallFlat, { kind: 'opening', id: 'o_entry' })!.title).toBe('Door')
    expect(rows({ kind: 'opening', id: 'o_win_bed' })).toEqual({
      Type: 'Window',
      Width: '1.20 m',
      Height: '1.20 m',
      Sill: '0.90 m',
      'Offset from wall start': '1.50 m',
      Source: 'Estimated, 48 % sure',
    })
  })
  test('a room', () => {
    expect(describeSelection(smallFlat, { kind: 'room', id: 'r_bath' })!.title).toBe('Room')
    expect(rows({ kind: 'room', id: 'r_bath' })).toEqual({
      Name: 'Baño',
      Type: 'Bathroom',
      Area: '4.8 m²',
      Floor: 'Baldosa',
      Source: 'Confirmed by you',
    })
  })
  test('a room without a name or floor', () => {
    const scene = structuredClone(smallFlat)
    const room = scene.levels[0]!.rooms[0]!
    room.name = ''
    delete room.floorMaterialId
    const r = Object.fromEntries(describeSelection(scene, { kind: 'room', id: 'r_living' })!.rows)
    expect(r.Name).toBe('Living kitchen')
    expect(r.Floor).toBe('None')
    expect(r.Type).toBe('Living kitchen')
  })
  test('unnamed rooms read as their type, numbered when it repeats, Room N when other', () => {
    const scene = structuredClone(smallFlat)
    const rooms = scene.levels[0]!.rooms
    rooms[1]!.name = ''
    rooms[2]!.name = ''
    rooms[2]!.type = 'bedroom'
    const name = (id: string) =>
      Object.fromEntries(describeSelection(scene, { kind: 'room', id })!.rows).Name
    expect(name('r_bed')).toBe('Bedroom 1')
    expect(name('r_bath')).toBe('Bedroom 2')
    rooms[2]!.type = 'other'
    expect(name('r_bath')).toBe('Room 3')
    expect(describePath(scene, '/levels/0/rooms/2/prov')).toBe('Room 3')
    expect(describePath(scene, '/levels/0/rooms/1/labelProv')).toBe('Name of room Bedroom')
  })
  test('a photo and the tour start', () => {
    const photo = describeSelection(smallFlat, { kind: 'photo', id: smallFlat.photos[0]!.fileId })!
    expect(photo.title).toBe('Photo 1')
    expect(Object.fromEntries(photo.rows)).toMatchObject({ Room: 'Salón-cocina', Direction: '35°' })
    const bare = describeSelection(smallFlat, { kind: 'photo', id: smallFlat.photos[2]!.fileId })!
    expect(Object.fromEntries(bare.rows)).toEqual({ Room: 'Baño', Source: 'Estimated, 42 % sure' })
    const start = describeSelection(smallFlat, { kind: 'start', id: 'start' })!
    expect(start.title).toBe('Tour start')
    expect(Object.fromEntries(start.rows)).toMatchObject({
      Direction: '0°',
      'Eye height': '1.60 m',
    })
  })
  test('says where the data came from', () => {
    const source = (scene: Scene) =>
      Object.fromEntries(describeSelection(scene, { kind: 'wall', id: 'w_s' })!.rows).Source
    expect(source(cleanFlat)).toBe('Confirmed by you')
    const scene = structuredClone(smallFlat)
    scene.levels[0]!.walls[0]!.prov = { source: 'default' }
    expect(source(scene)).toBe('Default value')
  })
})
