import { describe, expect, test } from 'vitest'
import {
  LIMITS,
  parseNumber,
  validateNewRoom,
  validateNewWall,
  validateLevelHeight,
  validateNewOpening,
  validateOpening,
  validateRoomName,
  validateStart,
  validateWall,
} from './limits'
import type { Point, Scene } from '../scene/schema'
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

const square = (size: number, at = 20): Point[] => [
  [at, at],
  [at + size, at],
  [at + size, at + size],
  [at, at + size],
]
const manyWalls = (n: number): Scene => ({
  ...smallFlat,
  levels: [
    {
      ...level,
      walls: Array.from({ length: n }, (_, i) => ({
        ...south,
        id: `w${i}`,
        openings: [],
      })),
    },
  ],
})
const manyRooms = (n: number): Scene => ({
  ...smallFlat,
  levels: [
    {
      ...level,
      rooms: Array.from({ length: n }, (_, i) => ({ ...level.rooms[0]!, id: `r${i}` })),
    },
  ],
})

describe('the limits of the backend, in one place', () => {
  test('are the ones the scene is checked against', () => {
    expect(LIMITS).toEqual({
      vertices: 200,
      rooms: 100,
      walls: 500,
      openingsPerWall: 20,
      coord: 1000,
    })
  })
})

describe('validateNewWall', () => {
  test('accepts a wall of 5 cm or more inside the plane', () => {
    expect(validateNewWall(smallFlat, [0, 0], [0.05, 0])).toBeNull()
    expect(validateNewWall(smallFlat, [-1000, 0], [1000, 0])).toBeNull()
  })

  test('refuses a shorter one and one that leaves the plane', () => {
    expect(validateNewWall(smallFlat, [0, 0], [0.04, 0])).toMatch(/at least 0\.05/i)
    expect(validateNewWall(smallFlat, [0, 0], [1001, 0])).toMatch(/1000/)
  })

  test('refuses the wall after the 500th', () => {
    expect(validateNewWall(manyWalls(499), [0, 0], [1, 0])).toBeNull()
    expect(validateNewWall(manyWalls(500), [0, 0], [1, 0])).toMatch(/500 walls/)
  })
})

describe('validateNewRoom', () => {
  test('accepts a simple outline of 0.5 m2 or more', () => {
    expect(validateNewRoom(smallFlat, square(2))).toBeNull()
  })

  test('refuses a small one, one that crosses itself and one that leaves the plane', () => {
    expect(validateNewRoom(smallFlat, square(0.5))).toMatch(/0\.5 m²/)
    const bow: Point[] = [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
    ]
    expect(validateNewRoom(smallFlat, bow)).toMatch(/crosses itself/)
    expect(validateNewRoom(smallFlat, square(2, 999))).toMatch(/1000/)
  })

  test('refuses fewer than three corners and more than 200', () => {
    expect(
      validateNewRoom(smallFlat, [
        [0, 0],
        [1, 0],
      ]),
    ).toMatch(/three corners/)
    const circle: Point[] = Array.from({ length: 201 }, (_, i) => [
      10 * Math.cos((i / 201) * 2 * Math.PI),
      10 * Math.sin((i / 201) * 2 * Math.PI),
    ])
    expect(validateNewRoom(smallFlat, circle)).toMatch(/200 corners/)
  })

  test('refuses the room after the 100th', () => {
    expect(validateNewRoom(manyRooms(99), square(2))).toBeNull()
    expect(validateNewRoom(manyRooms(100), square(2))).toMatch(/100 rooms/)
  })
})

describe('validateNewOpening', () => {
  const size = { widthM: 0.8, heightM: 2.1, sillM: 0 }
  test('accepts a free place on the wall', () => {
    expect(validateNewOpening(smallFlat, south.id, { ...size, offsetM: 5 })).toBeNull()
  })

  test('refuses what leaves the wall, overlaps or is too tall', () => {
    expect(validateNewOpening(smallFlat, south.id, { ...size, offsetM: 0.2 })).toMatch(/wall/i)
    expect(validateNewOpening(smallFlat, south.id, { ...size, offsetM: 2.1 })).toMatch(/overlap/i)
    expect(validateNewOpening(smallFlat, south.id, { ...size, offsetM: 5, heightM: 2.6 })).toMatch(
      /taller/i,
    )
    expect(validateNewOpening(smallFlat, 'nope', { ...size, offsetM: 1 })).toMatch(/wall/i)
  })
})

describe('validateNewOpening, how many', () => {
  test('refuses the 21st opening of a wall', () => {
    const crowded = (n: number): Scene => ({
      ...smallFlat,
      levels: [
        {
          ...level,
          walls: [
            {
              ...south,
              openings: Array.from({ length: n }, (_, i) => ({
                ...door,
                id: `o${i}`,
                offsetM: 0.3 + i * 0.35,
                widthM: 0.2,
              })),
            },
          ],
        },
      ],
    })
    const small = { widthM: 0.2, heightM: 2.1, sillM: 0, offsetM: 7.6 }
    expect(validateNewOpening(crowded(19), south.id, small)).toBeNull()
    expect(validateNewOpening(crowded(20), south.id, small)).toMatch(/20 openings/)
  })
})

describe('validateStart', () => {
  test('wants the tour start inside a room', () => {
    expect(validateStart(smallFlat, [2.5, 2])).toBeNull()
    expect(validateStart(smallFlat, [20, 20])).toMatch(/inside a room/i)
    expect(validateStart(smallFlat, [1001, 2])).toMatch(/1000/)
  })
})
