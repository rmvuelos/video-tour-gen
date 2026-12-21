import { describe, expect, it } from 'vitest'
import type { Room, Scene } from '../scene/schema'
import type { RoomHint } from '../uploads'
import { hintText, pendingHint, suggestionNotice, suggestPhotoRooms } from './photo-hints'
import { smallFlat } from './test-scene'

const [A, B, C] = smallFlat.photos.map((p) => p.fileId) as [string, string, string]
const base = smallFlat.levels[0]!.rooms[0]!
const room = (id: string, type: Room['type']): Room => ({ ...base, id, type })

/** The small flat with these rooms and three photos nobody has assigned. */
function sceneWith(rooms: Room[], photos = [A, B, C]): Scene {
  return {
    ...smallFlat,
    levels: [{ ...smallFlat.levels[0]!, rooms }],
    photos: photos.map((fileId) => ({
      fileId,
      roomId: null,
      assignmentProv: { source: 'default' },
    })),
  }
}
const hint = (type: RoomHint['type'], confidence = 0.82): RoomHint => ({ type, confidence })
const estimated = (confidence: number) =>
  ({ source: 'estimated', confidence, method: 'siglip2' }) as const

describe('suggestPhotoRooms', () => {
  it('assigns the photo to the only room of the suggested type, as estimated by siglip2', () => {
    const scene = sceneWith([room('r_k', 'kitchen'), room('r_b', 'bedroom')])
    const next = suggestPhotoRooms(scene, { [A]: hint('kitchen', 0.8213) })
    expect(next.photos[0]).toMatchObject({ roomId: 'r_k', assignmentProv: estimated(0.82) })
    expect(next.photos[1]).toBe(scene.photos[1])
  })

  it('does nothing when there is no room of that type', () => {
    const scene = sceneWith([room('r_b', 'bedroom')])
    expect(suggestPhotoRooms(scene, { [A]: hint('kitchen') })).toBe(scene)
  })

  it('does nothing when there are several rooms of that type', () => {
    const scene = sceneWith([room('r_1', 'bedroom'), room('r_2', 'bedroom')])
    expect(suggestPhotoRooms(scene, { [A]: hint('bedroom') })).toBe(scene)
  })

  it.each(['kitchen', 'living', 'dining'] as const)(
    'sends a %s photo to the only living_kitchen when there is no room of its type',
    (type) => {
      const scene = sceneWith([room('r_lk', 'living_kitchen'), room('r_b', 'bedroom')])
      expect(suggestPhotoRooms(scene, { [A]: hint(type) }).photos[0]!.roomId).toBe('r_lk')
    },
  )

  it('prefers a room of the exact type over the living_kitchen', () => {
    const scene = sceneWith([room('r_lk', 'living_kitchen'), room('r_k', 'kitchen')])
    expect(suggestPhotoRooms(scene, { [A]: hint('kitchen') }).photos[0]!.roomId).toBe('r_k')
  })

  it('does not fall back to the living_kitchen when there are two, or for other types', () => {
    const two = sceneWith([room('r_1', 'living_kitchen'), room('r_2', 'living_kitchen')])
    expect(suggestPhotoRooms(two, { [A]: hint('kitchen') })).toBe(two)
    const one = sceneWith([room('r_lk', 'living_kitchen')])
    expect(suggestPhotoRooms(one, { [A]: hint('bedroom') })).toBe(one)
  })

  it('does not fall back when there are several rooms of the exact type', () => {
    const scene = sceneWith([
      room('r_1', 'kitchen'),
      room('r_2', 'kitchen'),
      room('r_lk', 'living_kitchen'),
    ])
    expect(suggestPhotoRooms(scene, { [A]: hint('kitchen') })).toBe(scene)
  })

  it('never overrides what the person decided, nor a photo that already has a room', () => {
    const rooms = [room('r_k', 'kitchen'), room('r_b', 'bedroom')]
    const scene = sceneWith(rooms)
    const decided: Scene = {
      ...scene,
      photos: [
        { fileId: A, roomId: 'r_b', assignmentProv: { source: 'user' } },
        { fileId: B, roomId: null, assignmentProv: { source: 'user' } }, // «No room», on purpose
        { fileId: C, roomId: 'r_b', assignmentProv: estimated(0.9) },
      ],
    }
    const hints = { [A]: hint('kitchen'), [B]: hint('kitchen'), [C]: hint('kitchen') }
    expect(suggestPhotoRooms(decided, hints)).toBe(decided)
  })

  it('suggests nothing under 0.35, and does from 0.35, leaving it to review under 0.6', () => {
    const scene = sceneWith([room('r_k', 'kitchen')])
    expect(suggestPhotoRooms(scene, { [A]: hint('kitchen', 0.34) })).toBe(scene)
    const low = suggestPhotoRooms(scene, { [A]: hint('kitchen', 0.35) })
    expect(low.photos[0]).toMatchObject({ roomId: 'r_k', assignmentProv: estimated(0.35) })
  })

  it('ignores photos without a hint and is stable once applied', () => {
    const scene = sceneWith([room('r_k', 'kitchen')])
    expect(suggestPhotoRooms(scene, {})).toBe(scene)
    const once = suggestPhotoRooms(scene, { [A]: hint('kitchen') })
    expect(suggestPhotoRooms(once, { [A]: hint('kitchen') })).toBe(once)
  })
})

describe('pendingHint', () => {
  const photo = (over: object = {}) => ({
    fileId: A,
    roomId: null,
    assignmentProv: { source: 'default' as const },
    ...over,
  })
  it('is the hint of a photo with no room and no decision, over the threshold', () => {
    expect(pendingHint(photo(), { [A]: hint('kitchen', 0.5) })).toEqual(hint('kitchen', 0.5))
  })
  it.each([
    ['no hint', photo(), {}],
    ['too low', photo(), { [A]: hint('kitchen', 0.2) }],
    ['a room', photo({ roomId: 'r' }), { [A]: hint('kitchen') }],
    ['the user', photo({ assignmentProv: { source: 'user' } }), { [A]: hint('kitchen') }],
  ])('is null with %s', (_name, p, hints) => {
    expect(pendingHint(p, hints)).toBeNull()
  })
})

describe('hintText', () => {
  it.each([
    ['kitchen', 'Looks like a kitchen'],
    ['living', 'Looks like a living room'],
    ['office', 'Looks like a home office'],
    ['storage', 'Looks like a storage room'],
    ['living_kitchen', 'Looks like an open-plan living room'],
    ['bedroom', 'Looks like a bedroom'],
  ] as const)('%s', (type, text) => {
    expect(hintText(hint(type))).toBe(text)
  })
})

describe('suggestionNotice', () => {
  const named = (id: string, type: Room['type'], name: string): Room => ({
    ...room(id, type),
    name,
  })
  const rooms = [named('r_k', 'kitchen', 'Kitchen'), named('r_n', 'bedroom', '')]
  const before = sceneWith(rooms)

  it('says which photo went to which room', () => {
    const after = suggestPhotoRooms(before, { [B]: hint('kitchen', 0.82) })
    expect(suggestionNotice(before, after)).toBe('Photo 2 assigned to Kitchen.')
  })

  it('adds «to review» under 0.6, and names an unnamed room by its number', () => {
    const low = suggestPhotoRooms(before, { [A]: hint('bedroom', 0.5) })
    expect(suggestionNotice(before, low)).toBe('Photo 1 assigned to Room 2, to review.')
  })

  it('counts when there are several', () => {
    const after = suggestPhotoRooms(before, {
      [A]: hint('kitchen', 0.9),
      [B]: hint('kitchen', 0.5),
      [C]: hint('bedroom', 0.8),
    })
    expect(suggestionNotice(before, after)).toBe(
      '3 photos assigned from what they look like, 1 to review.',
    )
  })

  it('is silent when nothing was suggested, or the person assigned it', () => {
    expect(suggestionNotice(before, before)).toBeNull()
    const by = {
      ...before,
      photos: before.photos.map((p, i) =>
        i ? p : { ...p, roomId: 'r_k', assignmentProv: { source: 'user' } as const },
      ),
    }
    expect(suggestionNotice(before, by)).toBeNull()
  })
})
