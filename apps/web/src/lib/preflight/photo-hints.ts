// What the photo classifier thinks each photo shows, turned into room assignments (phase C, D-35).
// A suggestion only ever fills a gap: it never touches a photo the person already decided on.
import type { Photo, Room, Scene } from '../scene/schema'
import type { RoomHint } from '../uploads'

/** Hints by photo file id. */
export type PhotoHints = Record<string, RoomHint>

/** Under this confidence a hint is noise: no suggestion at all (P-C4). */
const MIN_SUGGEST = 0.35
const METHOD = 'siglip2'
/** An open-plan room can hold the photo of any of these when the flat has no room of that type. */
const OPEN_PLAN: readonly Room['type'][] = ['kitchen', 'living', 'dining']

const round2 = (n: number) => Math.round(n * 100) / 100

/** The hint of a photo that is still waiting for a room and may get a suggestion, else null. */
export function pendingHint(photo: Photo, hints: PhotoHints): RoomHint | null {
  const hint = hints[photo.fileId]
  if (!hint || hint.confidence < MIN_SUGGEST) return null
  return photo.roomId === null && photo.assignmentProv.source === 'default' ? hint : null
}

/** The one room a hint points at: the only one of its type, or the only open-plan room. */
function target(rooms: Room[], type: RoomHint['type']): Room | null {
  const exact = rooms.filter((r) => r.type === type)
  if (exact.length > 0) return exact.length === 1 ? exact[0]! : null
  if (!OPEN_PLAN.includes(type)) return null
  const open = rooms.filter((r) => r.type === 'living_kitchen')
  return open.length === 1 ? open[0]! : null
}

/**
 * Assigns each photo without a room (and without a decision of the person) to the only room of the
 * type the classifier saw. The assignment is `estimated`, so under 0.6 it stays to review (D-30).
 * The same scene when nothing changes.
 */
export function suggestPhotoRooms(scene: Scene, hints: PhotoHints): Scene {
  const rooms = scene.levels[0]!.rooms
  const photos = scene.photos.map((photo) => {
    const hint = pendingHint(photo, hints)
    const room = hint && target(rooms, hint.type)
    if (!hint || !room) return photo
    const assignmentProv = {
      source: 'estimated',
      confidence: round2(hint.confidence),
      method: METHOD,
    } as const
    return { ...photo, roomId: room.id, assignmentProv }
  })
  return photos.some((p, i) => p !== scene.photos[i]) ? { ...scene, photos } : scene
}

const NAMES: Partial<Record<RoomHint['type'], string>> = {
  living: 'living room',
  living_kitchen: 'open-plan living room',
  dining: 'dining room',
  office: 'home office',
  storage: 'storage room',
}

/** «Looks like a kitchen»: short help for a photo that got no suggested room. */
export function hintText({ type }: RoomHint): string {
  const name = NAMES[type] ?? type
  return `Looks like ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`
}
