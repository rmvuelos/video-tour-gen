import { describe, expect, test } from 'vitest'
import { Scene } from '../scene/schema'
import { MIN_REFERENCE_PX, scaleFromArea, scaleFromReference } from './scale'
import { emptyScene, smallFlat } from './test-scene'

const wallEnd = (scene: Scene) => scene.levels[0]!.walls[0]!.b
const line = (lengthPx: number, lengthM: number) => ({
  aPx: [200, 1100] as [number, number],
  bPx: [200 + lengthPx, 1100] as [number, number],
  lengthM,
})

describe('scaleFromReference', () => {
  test('sets metersPerPx from the segment, as the user, and rescales the geometry', () => {
    const result = scaleFromReference(smallFlat, line(1000, 5))
    if (!result.ok) throw new Error(result.message)
    const cal = result.scene.plan!.calibration
    expect(cal.metersPerPx).toBeCloseTo(0.005)
    expect(cal.method).toBe('reference')
    expect(cal.prov).toEqual({ source: 'user' })
    expect(cal.reference).toEqual(line(1000, 5))
    expect(wallEnd(result.scene)[0]).toBeCloseTo(wallEnd(smallFlat)[0] * 1.25)
    expect(Scene.safeParse(result.scene).success).toBe(true)
  })

  test('refuses a length that is not positive, or too long, with the range', () => {
    for (const metres of [0, -1, 1000.5, Number.NaN]) {
      const result = scaleFromReference(smallFlat, line(500, metres))
      expect(result).toEqual({ ok: false, message: 'More than 0 and up to 1000 m' })
    }
  })

  test('refuses a segment that is too short', () => {
    const result = scaleFromReference(smallFlat, line(MIN_REFERENCE_PX - 1, 2))
    expect(result).toEqual({ ok: false, message: 'The segment is too short: at least 10 px' })
  })

  test('refuses an end outside the plan image', () => {
    const outside = { ...line(500, 2), bPx: [2500, 1100] as [number, number] }
    expect(scaleFromReference(smallFlat, outside)).toEqual({
      ok: false,
      message: 'Both ends must be inside the plan: x 0 to 2400, y 0 to 1200 px',
    })
  })

  test('says why a scale the schema refuses cannot be used', () => {
    expect(scaleFromReference(smallFlat, line(10, 1000))).toEqual({
      ok: false,
      message: 'That scale is not possible: 1 px would be more than 10 m',
    })
  })

  test('says so when rescaling would push the plan past 1000 m', () => {
    expect(scaleFromReference(smallFlat, line(1000, 1000))).toEqual({
      ok: false,
      message: 'The plan would not fit: it would reach past 1000 m from the origin',
    })
  })

  test('needs a plan', () => {
    expect(scaleFromReference({ ...smallFlat, plan: null }, line(500, 2))).toEqual({
      ok: false,
      message: 'There is no plan to set the scale on',
    })
  })
})

describe('scaleFromArea', () => {
  test('makes the rooms add up to the declared area', () => {
    const result = scaleFromArea(smallFlat, 50, 'useful')
    if (!result.ok) throw new Error(result.message)
    const cal = result.scene.plan!.calibration
    expect(cal.metersPerPx).toBeCloseTo(0.004 * Math.sqrt(50 / 32), 6)
    expect(cal).toMatchObject({ method: 'area', areaM2: 50, areaKind: 'useful' })
    expect(cal.prov).toEqual({ source: 'user' })
    expect(cal.reference).toBeUndefined()
  })

  test('takes the walls out of a built area', () => {
    const result = scaleFromArea(smallFlat, 50, 'built')
    if (!result.ok) throw new Error(result.message)
    expect(result.scene.plan!.calibration.metersPerPx).toBeCloseTo(0.004 * Math.sqrt(42.5 / 32), 6)
    expect(result.scene.plan!.calibration.areaKind).toBe('built')
  })

  test('needs a room to compare with', () => {
    expect(scaleFromArea(emptyScene, 32, 'useful')).toEqual({
      ok: false,
      message: 'Trace at least one room first: the scale is worked out from their area',
    })
  })

  test('refuses an area that is not positive', () => {
    expect(scaleFromArea(smallFlat, 0, 'useful').ok).toBe(false)
  })
})
