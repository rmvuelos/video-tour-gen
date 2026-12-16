import { describe, expect, test } from 'vitest'
import type { Calibration, Scene } from '../scene/schema'
import { calibrationIssues, canRecalibrate } from './calibration'
import { cleanFlat } from './test-scene'

const base = cleanFlat.plan!.calibration
const reference: NonNullable<Calibration['reference']> = { aPx: [0, 0], bPx: [10, 0], lengthM: 1 }
const calibration = (patch: Partial<Calibration>): Calibration => ({ ...base, ...patch })
const MISMATCH = [{ path: '/plan/calibration/prov/source', code: 'calibration_prov_mismatch' }]

describe('calibrationIssues (calibration_prov_mismatch of the backend)', () => {
  test.each([
    ['area', 'estimated', true],
    ['area', 'user', true],
    ['area', 'default', false],
    ['area', 'detected', false],
    ['dimension', 'user', true],
    ['dimension', 'estimated', false],
    ['reference', 'user', true],
    ['reference', 'default', false],
    ['assumed', 'default', true],
    ['assumed', 'user', false],
  ] as const)('%s with a %s source is allowed: %s', (method, source, allowed) => {
    const prov =
      source === 'user' || source === 'default' ? { source } : { source, confidence: 0.9 }
    expect(calibrationIssues(calibration({ method, prov, reference }))).toEqual(
      allowed ? [] : MISMATCH,
    )
  })
})

describe('canRecalibrate', () => {
  const doubled = calibration({
    metersPerPx: base.metersPerPx * 2,
    method: 'reference',
    reference,
    prov: { source: 'user' },
  })

  test('rescales what is traced and swaps the calibration', () => {
    const result = canRecalibrate(cleanFlat, doubled)
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) throw new Error('unreachable')
    expect(result.scene.levels[0]!.walls[0]!.b[0]).toBeCloseTo(16)
    expect(result.scene.plan!.calibration).toEqual(doubled)
  })

  test('the same scale only swaps the calibration', () => {
    const result = canRecalibrate(
      cleanFlat,
      calibration({ method: 'reference', reference, prov: { source: 'user' } }),
    )
    expect(result.ok && result.scene.levels[0]!.walls[0]!.b).toEqual([8, 0])
  })

  test('the same calibration is the same scene', () => {
    const result = canRecalibrate(cleanFlat, base)
    expect(result.ok && result.scene).toBe(cleanFlat)
  })

  test('says why it refuses', () => {
    const noPlan: Scene = { ...cleanFlat, plan: null }
    expect(canRecalibrate(noPlan, doubled)).toEqual({ ok: false, reason: 'no_plan' })
    expect(canRecalibrate(cleanFlat, calibration({ metersPerPx: 0 }))).toEqual({
      ok: false,
      reason: 'invalid_calibration',
    })
    expect(canRecalibrate(cleanFlat, calibration({ method: 'dimension' }))).toEqual({
      ok: false,
      reason: 'invalid_calibration',
    })
    expect(canRecalibrate(cleanFlat, calibration({ method: 'assumed' }))).toEqual({
      ok: false,
      reason: 'calibration_prov_mismatch',
    })
    expect(canRecalibrate(cleanFlat, calibration({ metersPerPx: 9 }))).toEqual({
      ok: false,
      reason: 'out_of_range',
    })
  })

  test('checks the provenance even when the scale does not change', () => {
    const wrong = calibration({ method: 'reference', reference, prov: { source: 'default' } })
    expect(canRecalibrate(cleanFlat, wrong)).toEqual({
      ok: false,
      reason: 'calibration_prov_mismatch',
    })
  })

  test('a scene that was already out of range does not block the change', () => {
    const broken: Scene = {
      ...cleanFlat,
      tour: { start: { ...cleanFlat.tour.start, position: [5000, 0] } },
    }
    expect(canRecalibrate(broken, doubled).ok).toBe(true)
  })
})
