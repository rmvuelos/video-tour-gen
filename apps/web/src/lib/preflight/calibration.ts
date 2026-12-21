// Mirror of _calibration() and CALIBRATION_SOURCES in services/backend/app/scene/validation.py,
// plus the zod rules, so the UI can say why a calibration is refused instead of getting a 422.
import { polygonArea, rescale } from '../scene/geometry'
import { roomDisplayName } from '../scene/room-name'
import { Scene as SceneSchema, type Calibration, type Point, type Scene } from '../scene/schema'
import { MIN_ROOM_M2, MIN_WALL_M } from './limits'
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
      reason:
        | 'no_plan'
        | 'invalid_calibration'
        | 'calibration_prov_mismatch'
        | 'out_of_range'
        | 'wall_too_short'
        | 'room_too_small'
      /** What would break, for the message: "Wall 3 would be 0.03 m long". */
      detail?: string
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
  return k === 1 ? { ok: true, scene: next } : (shrunk(scene, next) ?? { ok: true, scene: next })
}

const wallLength = (w: { a: Point; b: Point }) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])

/** The backend refuses walls under 0.05 m and rooms under 0.5 m2: what the new scale would break, if anything. */
function shrunk(before: Scene, after: Scene): Extract<RecalibrateResult, { ok: false }> | null {
  const [was, is] = [before.levels[0]!, after.levels[0]!]
  const wall = is.walls.findIndex(
    (w, i) => wallLength(w) < MIN_WALL_M - 1e-9 && wallLength(was.walls[i]!) >= MIN_WALL_M - 1e-9,
  )
  if (wall !== -1) {
    const detail = `Wall ${wall + 1} would be ${wallLength(is.walls[wall]!).toFixed(2)} m long, under ${MIN_WALL_M} m`
    return { ok: false, reason: 'wall_too_short', detail }
  }
  const room = is.rooms.findIndex(
    (r, i) =>
      polygonArea(r.polygon) < MIN_ROOM_M2 - 1e-9 &&
      polygonArea(was.rooms[i]!.polygon) >= MIN_ROOM_M2 - 1e-9,
  )
  if (room === -1) return null
  const area = polygonArea(is.rooms[room]!.polygon).toFixed(2)
  const name = roomDisplayName(is.rooms, room)
  return {
    ok: false,
    reason: 'room_too_small',
    detail: `${name} would be ${area} m², under ${MIN_ROOM_M2} m²`,
  }
}
