// Mirror of _calibration() and CALIBRATION_SOURCES in services/backend/app/scene/validation.py,
// plus the zod rules, so the UI can say why a calibration is refused instead of getting a 422.
import { rescale } from '../scene/geometry'
import { Scene as SceneSchema, type Calibration, type Scene } from '../scene/schema'
import { deepEqual } from './same'

const CALIBRATION_SOURCES = {
  area: ['estimated', 'user'],
  dimension: ['user'],
  reference: ['user'],
  assumed: ['default'],
} as const

const CalibrationSchema = SceneSchema.shape.plan.unwrap().shape.calibration

export type CalibrationIssue = {
  path: '/plan/calibration/prov/source'
  code: 'calibration_prov_mismatch'
}

export function calibrationIssues(calibration: Calibration): CalibrationIssue[] {
  const allowed: readonly string[] = CALIBRATION_SOURCES[calibration.method]
  return allowed.includes(calibration.prov.source)
    ? []
    : [{ path: '/plan/calibration/prov/source', code: 'calibration_prov_mismatch' }]
}

export type RecalibrateResult =
  | { ok: true; scene: Scene }
  | {
      ok: false
      reason: 'no_plan' | 'invalid_calibration' | 'calibration_prov_mismatch' | 'out_of_range'
    }

/** The scene with the new calibration (everything traced rescaled), or why it cannot be. */
export function canRecalibrate(scene: Scene, calibration: Calibration): RecalibrateResult {
  if (!scene.plan) return { ok: false, reason: 'no_plan' }
  if (deepEqual(scene.plan.calibration, calibration)) return { ok: true, scene }
  if (!CalibrationSchema.safeParse(calibration).success) {
    return { ok: false, reason: 'invalid_calibration' }
  }
  if (calibrationIssues(calibration).length > 0) {
    return { ok: false, reason: 'calibration_prov_mismatch' }
  }
  const k = calibration.metersPerPx / scene.plan.calibration.metersPerPx
  const scaled = k === 1 ? scene : rescale(scene, k)
  const next = { ...scaled, plan: { ...scene.plan, calibration } }
  // a rescale can push points past the schema limits; a scene already broken is not blamed on it
  if (k !== 1 && SceneSchema.safeParse(scene).success && !SceneSchema.safeParse(next).success) {
    return { ok: false, reason: 'out_of_range' }
  }
  return { ok: true, scene: next }
}
