import type { Room } from './schema'

/** "living_kitchen" → "Living kitchen". */
export const roomTypeLabel = (type: string) =>
  (type.charAt(0).toUpperCase() + type.slice(1)).replaceAll('_', ' ')

/**
 * What to call a room in lists and announcements: its name, or when it has none the label of its
 * type, numbered when the type repeats. An `other` room has no label worth showing: "Room N".
 */
export function roomDisplayName(rooms: readonly Pick<Room, 'name' | 'type'>[], index: number) {
  const room = rooms[index]!
  if (room.name) return room.name
  if (room.type === 'other') return `Room ${index + 1}`
  const same = rooms.filter((r) => r.type === room.type)
  const label = roomTypeLabel(room.type)
  return same.length > 1 ? `${label} ${same.indexOf(room) + 1}` : label
}
