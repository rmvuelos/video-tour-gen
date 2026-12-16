import { describe, expect, test } from 'vitest'
import { Scene, type Calibration } from '../scene/schema'
import { cleanFlat, emptyScene, smallFlat } from './test-scene'
import { effectiveCalibration, planDraw, toneOf } from './plan-draw'

const cal: Pick<Calibration, 'metersPerPx' | 'originPx'> = {
  metersPerPx: 0.004,
  originPx: [200, 1100],
}
const draw = planDraw(smallFlat, cal)
const wall = (id: string) => draw.walls.find((w) => w.id === id)!
const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6))

describe('toneOf', () => {
  test('user data is confirmed, whatever else it carries', () => {
    expect(toneOf({ source: 'user' })).toBe('confirmed')
  })
  test('detected and estimated data is plain, default too', () => {
    expect(toneOf({ source: 'detected', confidence: 0.6 })).toBe('detected')
    expect(toneOf({ source: 'estimated', confidence: 0.9 })).toBe('detected')
    expect(toneOf({ source: 'default' })).toBe('detected')
  })
  test('confidence below 0.6 needs review', () => {
    expect(toneOf({ source: 'detected', confidence: 0.59 })).toBe('review')
    expect(toneOf({ source: 'estimated', confidence: 0.1 })).toBe('review')
  })
})

describe('effectiveCalibration', () => {
  test('uses the calibration of the plan and says it is real', () => {
    const { calibration, calibrated } = effectiveCalibration(smallFlat, 1200)
    expect(calibration.metersPerPx).toBe(0.004)
    expect(calibration.originPx).toEqual([200, 1100])
    expect(calibrated).toBe(true)
  })
  test('without a plan falls back to the default scale, origin at the bottom-left', () => {
    const { calibration, calibrated } = effectiveCalibration({ ...smallFlat, plan: null }, 900)
    expect(calibration).toEqual({ metersPerPx: 0.005, originPx: [0, 900] })
    expect(calibrated).toBe(false)
  })
  test('an assumed scale is drawn but not calibrated', () => {
    const plan = smallFlat.plan!
    const scene = Scene.parse({
      ...smallFlat,
      plan: {
        ...plan,
        calibration: { ...plan.calibration, method: 'assumed', prov: { source: 'default' } },
      },
    })
    // areaM2 is allowed to stay: only the method matters
    const { calibration, calibrated } = effectiveCalibration(scene, 1200)
    expect(calibration.metersPerPx).toBe(0.004)
    expect(calibrated).toBe(false)
  })
})

describe('walls', () => {
  test('one outline per piece, in pixels, with the real thickness', () => {
    // south wall: 8 m from a=(0,0), a door of 0.9 m at 2.0 m; thickness 0.2 m = 50 px
    const w = wall('w_s')
    expect(w.pieces).toHaveLength(2)
    const [first, second] = [w.pieces[0]!, w.pieces[1]!]
    // from -0.1 m (grows half a thickness) to the door start at 1.55 m
    close(first[0]!, [200 - 25, 1100 - 25])
    close(first[1]!, [200 + 1550 / 4, 1100 - 25])
    close(first[2]!, [200 + 1550 / 4, 1100 + 25])
    close(first[3]!, [200 - 25, 1100 + 25])
    // after the door (2.45 m) up to 8.1 m
    expect(second[0]![0]).toBeCloseTo(200 + 2450 / 4, 6)
    expect(second[1]![0]).toBeCloseTo(200 + 8100 / 4, 6)
  })
  test('the axis is the wall from a to b', () => {
    close(wall('w_e').axis[0], [2200, 1100])
    close(wall('w_e').axis[1], [2200, 100])
    expect(wall('w_e').pieces).toHaveLength(1)
  })
  test('a wall carries the tone of its provenance', () => {
    expect(wall('w_s').tone).toBe('detected')
    expect(planDraw(cleanFlat, cal).walls[0]!.tone).toBe('confirmed')
  })
  test('low confidence is review', () => {
    const lowConfidence = Scene.parse(
      JSON.parse(JSON.stringify(smallFlat).replace('"confidence":0.93', '"confidence":0.3')),
    )
    expect(planDraw(lowConfidence, cal).walls[0]!.tone).toBe('review')
  })
})

describe('openings', () => {
  test('a door is one line with its width, centred on the wall axis', () => {
    const o = wall('w_s').openings.find((x) => x.id === 'o_entry')!
    expect(o.type).toBe('door')
    expect(o.lines).toHaveLength(1)
    close(o.lines[0]![0], [200 + 1550 / 4, 1100])
    close(o.lines[0]![1], [200 + 2450 / 4, 1100])
  })
  test('a window is a double line, one on each side of the axis', () => {
    const o = wall('w_n').openings.find((x) => x.id === 'o_win_living')!
    expect(o.lines).toHaveLength(2)
    // north wall at y = 4 m -> 100 px; a third of the 50 px thickness on each side
    const ys = o.lines.map((l) => l[0][1]).sort((p, q) => p - q)
    expect(ys[0]).toBeCloseTo(100 - 50 / 3, 6)
    expect(ys[1]).toBeCloseTo(100 + 50 / 3, 6)
  })
  test('an open gap is a dotted line', () => {
    const scene = Scene.parse(
      JSON.parse(JSON.stringify(smallFlat).replace('"type":"door"', '"type":"opening"')),
    )
    const o = planDraw(scene, cal).walls[0]!.openings[0]!
    expect(o.type).toBe('opening')
    expect(o.lines).toHaveLength(1)
  })
})

describe('rooms', () => {
  test('the polygon in pixels, the label at the centroid and the area in m2', () => {
    const r = draw.rooms.find((x) => x.id === 'r_living')!
    expect(r.points).toHaveLength(4)
    close(r.centroid, [200 + 2.5 / 0.004, 1100 - 2 / 0.004])
    expect(r.areaM2).toBeCloseTo(20, 6)
    expect(r.name).toBe('Salón-cocina')
  })
  test('the tone is that of its least certain datum', () => {
    expect(draw.rooms.find((x) => x.id === 'r_living')!.tone).toBe('detected')
    expect(draw.rooms.find((x) => x.id === 'r_bed')!.tone).toBe('review') // name read at 0.55
    expect(draw.rooms.find((x) => x.id === 'r_bath')!.tone).toBe('confirmed')
  })
  test('the fill is the colour of the floor material', () => {
    expect(draw.rooms.find((x) => x.id === 'r_living')!.fill).toBe('#B08560')
    expect(draw.rooms.find((x) => x.id === 'r_bath')!.fill).toBe('#DADDE0')
  })
  test('a room without a floor material has no fill colour', () => {
    const scene = structuredClone(smallFlat)
    delete scene.levels[0]!.rooms[0]!.floorMaterialId
    expect(planDraw(scene, cal).rooms[0]!.fill).toBeNull()
  })
  test('a degenerate room still gets a finite label position', () => {
    const flat: Scene = {
      ...smallFlat,
      levels: [
        {
          ...smallFlat.levels[0]!,
          rooms: [
            {
              ...smallFlat.levels[0]!.rooms[0]!,
              polygon: [
                [1, 1],
                [2, 1],
                [3, 1],
              ],
            },
          ],
        },
      ],
    }
    const r = planDraw(flat, cal).rooms[0]!
    expect(Number.isFinite(r.centroid[0]) && Number.isFinite(r.centroid[1])).toBe(true)
  })
})

describe('pins and tour start', () => {
  test('numbers only the photos with a pose, by their place in the list', () => {
    expect(draw.pins.map((p) => p.number)).toEqual([1, 2])
    close(draw.pins[0]!.px, [200 + 0.6 / 0.004, 1100 - 0.6 / 0.004])
  })
  test('the start arrow keeps position and yaw', () => {
    close(draw.start.px, [200 + 2.5 / 0.004, 1100 - 2 / 0.004])
    expect(draw.start.yawDeg).toBe(0)
  })
  test('an empty scene draws nothing but the start', () => {
    const empty = planDraw(emptyScene, cal)
    expect([empty.walls, empty.rooms, empty.pins]).toEqual([[], [], []])
  })
})
