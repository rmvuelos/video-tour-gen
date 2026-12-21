import { describe, expect, it } from 'vitest'
import { roomDisplayName, roomTypeLabel } from './room-name'

const room = (type: string, name = '') => ({ type, name }) as never

describe('roomTypeLabel', () => {
  it('turns the type into words', () => {
    expect(roomTypeLabel('bedroom')).toBe('Bedroom')
    expect(roomTypeLabel('living_kitchen')).toBe('Living kitchen')
  })
})

describe('roomDisplayName', () => {
  it('keeps the name the person gave', () => {
    expect(roomDisplayName([room('bedroom', 'Dormitorio')], 0)).toBe('Dormitorio')
  })

  it('falls back to the label of the type', () => {
    const rooms = [room('living'), room('bedroom'), room('bathroom')]
    expect(rooms.map((_, i) => roomDisplayName(rooms, i))).toEqual([
      'Living',
      'Bedroom',
      'Bathroom',
    ])
  })

  it('numbers the rooms of a type that repeats', () => {
    const rooms = [room('bedroom'), room('bathroom'), room('bedroom')]
    expect(roomDisplayName(rooms, 0)).toBe('Bedroom 1')
    expect(roomDisplayName(rooms, 2)).toBe('Bedroom 2')
    expect(roomDisplayName(rooms, 1)).toBe('Bathroom')
  })

  it('numbers "other" by its place among all the rooms', () => {
    const rooms = [room('bedroom'), room('other')]
    expect(roomDisplayName(rooms, 1)).toBe('Room 2')
  })

  it('tells a named room apart from an unnamed one of the same type', () => {
    const rooms = [room('bedroom', 'Suite'), room('bedroom')]
    expect(roomDisplayName(rooms, 1)).toBe('Bedroom 2')
  })
})
