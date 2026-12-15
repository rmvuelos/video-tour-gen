import { describe, expect, test } from 'vitest'
import type { OpeningInput, WallInput } from './types'
import { wallSegments } from './wall-segments'

const PROV = { source: 'user' }
const opening = (over: Partial<OpeningInput>): OpeningInput => ({
  id: 'o',
  type: 'door',
  offsetM: 2,
  widthM: 1,
  heightM: 2.1,
  sillM: 0,
  prov: PROV,
  ...over,
})
const wall = (openings: OpeningInput[], thicknessM = 0.2): WallInput => ({
  id: 'w',
  a: [0, 0],
  b: [8, 0],
  thicknessM,
  prov: PROV,
  openings,
})

describe('wallSegments', () => {
  test('a wall without openings is one full-height block extended by half the thickness', () => {
    const segs = wallSegments(wall([]), 2.5)
    expect(segs).toEqual([{ kind: 'solid', u0: -0.1, u1: 8.1, y0: 0, y1: 2.5 }])
  })

  test('a door splits the wall into two sides plus a lintel, with no sill block', () => {
    const segs = wallSegments(wall([opening({})]), 2.5)
    expect(segs).toHaveLength(3)
    expect(segs.filter((s) => s.kind === 'solid').map((s) => [s.u0, s.u1])).toEqual([
      [-0.1, 1.5],
      [2.5, 8.1],
    ])
    const [lintel] = segs.filter((s) => s.kind === 'lintel')
    expect(lintel).toMatchObject({ u0: 1.5, u1: 2.5, y0: 2.1, y1: 2.5 })
  })

  test('a window adds a sill block up to sillM and a lintel from sillM + heightM', () => {
    const segs = wallSegments(
      wall([opening({ type: 'window', offsetM: 4, widthM: 1.5, heightM: 1.2, sillM: 0.9 })]),
      2.5,
    )
    expect(segs).toHaveLength(4)
    expect(segs.find((s) => s.kind === 'sill')).toMatchObject({
      u0: 3.25,
      u1: 4.75,
      y0: 0,
      y1: 0.9,
    })
    const lintel = segs.find((s) => s.kind === 'lintel')
    expect(lintel?.y0).toBeCloseTo(2.1)
    expect(lintel?.y1).toBe(2.5)
  })

  test('openings are processed in offset order and each adds its own blocks', () => {
    const segs = wallSegments(
      wall([
        opening({ id: 'b', type: 'window', offsetM: 5.5, widthM: 1.5, heightM: 1.2, sillM: 0.9 }),
        opening({ id: 'a', type: 'window', offsetM: 1.5, widthM: 1.2, heightM: 1.2, sillM: 0.9 }),
      ]),
      2.5,
    )
    // 3 solid gaps + (sill + lintel) per window
    expect(segs).toHaveLength(7)
    expect(segs.filter((s) => s.kind === 'solid').map((s) => [s.u0, s.u1])).toEqual([
      [-0.1, 0.9],
      [2.1, 4.75],
      [6.25, 8.1],
    ])
  })

  test('an opening that reaches the top has no lintel; one at the wall end leaves only the corner extension', () => {
    const segs = wallSegments(wall([opening({ offsetM: 7.5, widthM: 1, heightM: 2.5 })]), 2.5)
    expect(segs.map((s) => s.kind)).toEqual(['solid', 'solid'])
    expect(segs[1]).toMatchObject({ u0: 8, u1: 8.1 })
  })
})
