// The two ways to set the scale (gate §5): from a segment of known length and from the declared
// area. Both end in canRecalibrate, so what the editor receives is a scene the backend accepts.
import { polygonArea } from '../scene/geometry'
import type { Calibration, Point, Scene } from '../scene/schema'
import { canRecalibrate } from './calibration'
import { USER } from './confirm'

export const MIN_REFERENCE_PX = 10
const MAX_LENGTH_M = 1000
/** A built area counts the walls; the rooms are only the usable part of it. */
const USABLE_OF_BUILT = 0.85 // shortcut: a typical ratio, not measured; revisit with real flats

export type ScaleResult = { ok: true; scene: Scene } | { ok: false; message: string }
export type Reference = { aPx: Point; bPx: Point; lengthM: number }

const REFUSED = {
  no_plan: 'There is no plan to set the scale on',
  invalid_calibration: 'That scale is not possible: 1 px would be more than 10 m',
  calibration_prov_mismatch: 'That scale cannot be confirmed by you',
  out_of_range: 'The plan would not fit: it would reach past 1000 m from the origin',
} as const

const fail = (message: string): ScaleResult => ({ ok: false, message })

function apply(scene: Scene, calibration: Calibration): ScaleResult {
  const result = canRecalibrate(scene, calibration)
  return result.ok ? result : fail(REFUSED[result.reason])
}

export function scaleFromReference(scene: Scene, ref: Reference): ScaleResult {
  const { plan } = scene
  if (!plan) return fail(REFUSED.no_plan)
  const { aPx, bPx, lengthM } = ref
  if (!(lengthM > 0 && lengthM <= MAX_LENGTH_M))
    return fail(`More than 0 and up to ${MAX_LENGTH_M} m`)
  const inside = ([x, y]: Point) => x >= 0 && x <= plan.widthPx && y >= 0 && y <= plan.heightPx
  if (!inside(aPx) || !inside(bPx)) {
    return fail(
      `Both ends must be inside the plan: x 0 to ${plan.widthPx}, y 0 to ${plan.heightPx} px`,
    )
  }
  const px = Math.hypot(bPx[0] - aPx[0], bPx[1] - aPx[1])
  if (px < MIN_REFERENCE_PX) {
    return fail(`The segment is too short: at least ${MIN_REFERENCE_PX} px`)
  }
  return apply(scene, {
    ...plan.calibration,
    metersPerPx: lengthM / px,
    method: 'reference',
    reference: { aPx, bPx, lengthM },
    prov: USER,
  })
}

// a stale segment would contradict the new method
const withoutReference = (cal: Calibration) =>
  Object.fromEntries(Object.entries(cal).filter(([key]) => key !== 'reference')) as Calibration

/** The rooms (as traced now) are made to add up to the declared area. */
export function scaleFromArea(
  scene: Scene,
  declaredM2: number,
  kind: NonNullable<Calibration['areaKind']>,
): ScaleResult {
  const { plan } = scene
  if (!plan) return fail(REFUSED.no_plan)
  const traced = scene.levels[0]!.rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0)
  if (traced === 0) {
    return fail('Trace at least one room first: the scale is worked out from their area')
  }
  if (!(declaredM2 > 0)) return fail('The declared area must be more than 0 m²')
  const target = declaredM2 * (kind === 'built' ? USABLE_OF_BUILT : 1)
  return apply(scene, {
    ...withoutReference(plan.calibration),
    metersPerPx: plan.calibration.metersPerPx * Math.sqrt(target / traced),
    method: 'area',
    areaM2: declaredM2,
    areaKind: kind,
    prov: USER,
  })
}
