import { describe, expect, test } from 'vitest'
import {
  parseNumber,
  validateLevelHeight,
  validateOpening,
  validateRoomName,
  validateWall,
} from './limits'
import { smallFlat } from './test-scene'

const level = smallFlat.levels[0]!
const south = level.walls[0]! // 8 m long, with one door
const door = south.openings[0]!

describe('parseNumber', () => {
  test('reads a plain number with a dot or a comma', () => {
    expect(parseNumber('1.25')).toBe(1.25)
    expect(parseNumber(' 1,25 ')).toBe(1.25)
    expect(parseNumber('-3')).toBe(-3)
  })

  test('reads .5, 5. and the typographic minus', () => {
    expect(parseNumber('.5')).toBe(0.5)
    expect(parseNumber('5.')).toBe(5)
    expect(parseNumber('\u22123.5')).toBe(-3.5)
  })

  test('refuses what is not one number', () => {
    for (const text of ['', ' ', 'abc', '1,2,3', '1e3', '0x10', 'Infinity', '1 m']) {
      expect(parseNumber(text)).toBeNull()
    }
  })
})

describe('validateWall', () => {
  const check = (patch: Parameters<typeof validateWall>[2]) =>
    validateWall(smallFlat, south.id, patch)

  test('accepts the wall as it is and a sane change', () => {
    expect(check({})).toBeNull()
    expect(check({ thicknessM: 0.3 })).toBeNull()
    expect(check({ heightM: 3 })).toBeNull()
  })

  test('keeps the thickness and the height inside what the backend accepts', () => {
    expect(check({ thicknessM: 0.04 })).toMatch(/0\.05.*1/)
    expect(check({ thicknessM: 1.01 })).toMatch(/0\.05.*1/)
    expect(check({ heightM: 1.9 })).toMatch(/2.*5/)
    expect(check({ heightM: 5.1 })).toMatch(/2.*5/)
  })

  test('refuses a wall that is too short or that leaves the plane', () => {
    expect(check({ b: [0.04, 0] })).toMatch(/at least 0\.05/i)
    expect(check({ b: [1001, 0] })).toMatch(/1000/)
    expect(check({ a: [0, -1000.5] })).toMatch(/1000/)
  })

  test('refuses a shorter wall that would leave an opening outside', () => {
    expect(check({ b: [2, 0] })).toMatch(/opening/i)
    expect(check({ b: [3, 0] })).toBeNull()
  })

  test('refuses a height that leaves an opening taller than the wall', () => {
    expect(check({ heightM: 2 })).toMatch(/opening/i)
    expect(validateWall(smallFlat, 'nope', { thicknessM: 0.2 })).toBeNull()
  })
})

describe('validateOpening', () => {
  const check = (patch: Parameters<typeof validateOpening>[2]) =>
    validateOpening(smallFlat, door.id, patch)

  test('accepts the opening as it is and a sane change', () => {
    expect(check({})).toBeNull()
    expect(check({ widthM: 1, offsetM: 3, sillM: 0.1, heightM: 2 })).toBeNull()
  })

  test('keeps each size inside the range of the schema', () => {
    expect(check({ widthM: 0 })).toMatch(/more than 0/i)
    expect(check({ widthM: 10.5 })).toMatch(/10/)
    expect(check({ heightM: 0 })).toMatch(/more than 0/i)
    expect(check({ heightM: 5.5 })).toMatch(/5/)
    expect(check({ sillM: -0.1 })).toMatch(/0.*5/)
    expect(check({ sillM: 5.1 })).toMatch(/0.*5/)
    expect(check({ offsetM: -1 })).toMatch(/0.*1000/)
  })

  test('refuses an opening that sticks out of the wall', () => {
    expect(check({ offsetM: 0.2 })).toMatch(/wall/i)
    expect(check({ offsetM: 7.8 })).toMatch(/wall/i)
    expect(check({ widthM: 9 })).toMatch(/wall/i)
  })

  test('refuses an opening taller than the wall, counting the sill', () => {
    expect(check({ sillM: 0.5 })).toMatch(/taller/i)
    expect(check({ heightM: 2.6 })).toMatch(/taller/i)
  })

  test('uses the own height of the wall when it has one', () => {
    const tall = {
      ...smallFlat,
      levels: [
        {
          ...level,
          walls: [{ ...south, heightM: 3 }, ...level.walls.slice(1)],
        },
      ],
    }
    expect(validateOpening(tall, door.id, { heightM: 2.9 })).toBeNull()
  })

  test('refuses two openings on top of each other and allows them side by side', () => {
    const two = {
      ...smallFlat,
      levels: [
        {
          ...level,
          walls: [
            {
              ...south,
              openings: [door, { ...door, id: 'o_second', offsetM: 5, type: 'window' as const }],
            },
            ...level.walls.slice(1),
          ],
        },
      ],
    }
    expect(validateOpening(two, 'o_second', { offsetM: 2.5 })).toMatch(/overlap/i)
    expect(validateOpening(two, 'o_second', { offsetM: 3.5 })).toBeNull()
  })

  test('an unknown id has nothing to refuse', () => {
    expect(validateOpening(smallFlat, 'nope', { widthM: 99 })).toBeNull()
  })
})

describe('validateLevelHeight', () => {
  test('keeps the height between 2 and 5 m', () => {
    expect(validateLevelHeight(smallFlat, 2.7)).toBeNull()
    expect(validateLevelHeight(smallFlat, 1.9)).toMatch(/2.*5/)
    expect(validateLevelHeight(smallFlat, 5.1)).toMatch(/2.*5/)
  })

  test('refuses a height lower than the tallest opening on a wall without own height', () => {
    expect(validateLevelHeight(smallFlat, 2)).toMatch(/opening/i)
  })
})

describe('validateRoomName', () => {
  test('allows up to 60 characters', () => {
    expect(validateRoomName('a'.repeat(60))).toBeNull()
    expect(validateRoomName('a'.repeat(61))).toMatch(/60/)
  })
})
