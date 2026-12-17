import { describe, expect, test } from 'vitest'
import { approvalHelp, issueKeys, issueName, issuePlace, issueText } from './issues'
import { smallFlat } from './test-scene'

const level = smallFlat.levels[0]!
const withDoor = level.walls.findIndex((w) => w.openings.length > 0)
const wall = level.walls[withDoor]!
const doorPath = `/levels/0/walls/${withDoor}/openings/0/offsetM`

describe('issueText', () => {
  test('says how to correct the ones people can cause', () => {
    expect(issueText('opening_out_of_wall')).toBe('The opening does not fit in this wall.')
    expect(issueText('polygon_not_simple')).toBe('The outline of this room crosses itself.')
  })

  test('falls back to the code in plain words', () => {
    expect(issueText('something_new_happened')).toBe('Something new happened.')
  })
})

describe('issuePlace', () => {
  test('finds the opening, the wall and the room a path points into', () => {
    expect(issuePlace(smallFlat, doorPath)?.selection).toEqual({
      kind: 'opening',
      id: wall.openings[0]!.id,
    })
    expect(issuePlace(smallFlat, `/levels/0/walls/${withDoor}`)?.selection).toEqual({
      kind: 'wall',
      id: wall.id,
    })
    expect(issuePlace(smallFlat, '/levels/0/rooms/1/polygon')?.selection).toEqual({
      kind: 'room',
      id: level.rooms[1]!.id,
    })
  })

  test('finds a photo and the tour start', () => {
    expect(issuePlace(smallFlat, '/photos/0/roomId')?.selection.kind).toBe('photo')
    expect(issuePlace(smallFlat, '/tour/start/position')?.selection).toEqual({
      kind: 'start',
      id: 'start',
    })
  })

  test('has no place for what is not an element, or an element that is gone', () => {
    expect(issuePlace(smallFlat, '/plan/fileId')).toBeNull()
    expect(issuePlace(smallFlat, '/levels/0/walls/99')).toBeNull()
    expect(issuePlace(smallFlat, null)).toBeNull()
  })
})

describe('issueName and issueKeys', () => {
  test('name the element in words', () => {
    expect(issueName(smallFlat, doorPath)).toBe(`Door on wall ${withDoor + 1}`)
    expect(issueName(smallFlat, '/plan/fileId')).toBe('The plan')
    expect(issueName(smallFlat, null)).toBe('The plan')
  })

  test('list the canvas elements that have a problem, once each', () => {
    const keys = issueKeys(smallFlat, [
      { code: 'opening_overlap', message: '', path: doorPath },
      { code: 'opening_overlap', message: '', path: doorPath },
      { code: 'tour_start_outside_room', message: '', path: '/tour/start/position' },
      { code: 'plan_not_found', message: '', path: '/plan/fileId' },
    ])
    expect(keys).toEqual([`opening:${wall.openings[0]!.id}`])
  })
})

describe('approvalHelp', () => {
  const codes = (...list: string[]) => list.map((code) => ({ code }))

  test('has nothing to say when nothing is missing', () => {
    expect(approvalHelp([])).toEqual([])
  })

  test('says each thing in the words of the bar, in the order of the design', () => {
    expect(
      approvalHelp(
        codes(
          'low_confidence',
          'no_rooms',
          'photo_unassigned',
          'low_confidence',
          'scale_not_calibrated',
          'photo_unassigned',
        ),
      ),
    ).toEqual([
      'Set the scale',
      '2 photos without a room',
      '2 items to review',
      'Add at least one room',
    ])
  })

  test('counts one in the singular', () => {
    expect(approvalHelp(codes('photo_unassigned', 'low_confidence'))).toEqual([
      '1 photo without a room',
      '1 item to review',
    ])
  })

  test('keeps what the server adds, once each and without the full stop', () => {
    expect(
      approvalHelp(codes('opening_overlap', 'opening_overlap', 'unheard_of', 'no_rooms')),
    ).toEqual(['Add at least one room', 'Two openings overlap on this wall', 'Unheard of'])
  })
})
