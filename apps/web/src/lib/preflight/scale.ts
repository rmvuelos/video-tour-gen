// The two ways to set the scale (gate §5): from a segment of known length and from the declared
// area. Both end in canRecalibrate, so what the editor receives is a scene the backend accepts.
import { polygonArea } from '../scene/geometry'
import type { Calibration, Point, Scene } from '../scene/schema'
import { canRecalibrate } from './calibration'
import { USER } from './confirm'
import { outerOutline, scaleForBuiltArea } from './outer-outline'

export const MIN_REFERENCE_PX = 10
const MAX_LENGTH_M = 1000

/** `culprit` is what to fix: the two ends, the typed length or the declared area. */
export type ScaleResult =
  | { ok: true; scene: Scene }
  | { ok: false; message: string; culprit: 'segment' | 'length' | 'area' }
export type Reference = { aPx: Point; bPx: Point; lengthM: number }

const fail = (message: string, culprit: 'segment' | 'length' | 'area'): ScaleResult => ({
  ok: false,
  message,
  culprit,
})

function apply(scene: Scene, calibration: Calibration, culprit: 'length' | 'area'): ScaleResult {
  const result = canRecalibrate(scene, calibration)
  if (result.ok) return result
  const fix = culprit === 'length' ? 'Use a longer length or a shorter segment' : 'Check the area'
  const messages = {
    no_plan: 'There is no plan to set the scale on',
    invalid_calibration:
      culprit === 'length'
        ? 'Use a longer segment or a smaller length: 1 px would be more than 10 m'
        : 'That area gives a scale that is not possible: 1 px would be more than 10 m',
    calibration_prov_mismatch: 'That scale cannot be confirmed by you',
    out_of_range:
      culprit === 'length'
        ? 'The plan would reach past 1000 m from the origin. Use a smaller length or a longer segment'
        : 'The plan would reach past 1000 m from the origin. Check the area',
    wall_too_short: `${result.detail}. ${fix}`,
    room_too_small: `${result.detail}. ${fix}`,
  } as const
  return fail(messages[result.reason], culprit)
}

export function scaleFromReference(scene: Scene, ref: Reference): ScaleResult {
  const { plan } = scene
  if (!plan) return fail('There is no plan to set the scale on', 'segment')
  const { aPx, bPx, lengthM } = ref
  if (!(lengthM > 0 && lengthM <= MAX_LENGTH_M)) {
    return fail(`Length must be more than 0 and at most ${MAX_LENGTH_M} m`, 'length')
  }
  const inside = ([x, y]: Point) => x >= 0 && x <= plan.widthPx && y >= 0 && y <= plan.heightPx
  if (!inside(aPx) || !inside(bPx)) {
    return fail(
      `Both ends must be inside the plan: x 0 to ${plan.widthPx}, y 0 to ${plan.heightPx} px`,
      'segment',
    )
  }
  const px = Math.hypot(bPx[0] - aPx[0], bPx[1] - aPx[1])
  if (px < MIN_REFERENCE_PX) {
    return fail(`The segment is too short: use one of at least ${MIN_REFERENCE_PX} px`, 'segment')
  }
  return apply(
    scene,
    {
      ...plan.calibration,
      metersPerPx: lengthM / px,
      method: 'reference',
      reference: { aPx, bPx, lengthM },
      prov: USER,
    },
    'length',
  )
}

// a stale segment would contradict the new method
const withoutReference = (cal: Calibration) =>
  Object.fromEntries(Object.entries(cal).filter(([key]) => key !== 'reference')) as Calibration

/**
 * The rooms (as traced now) are made to add up to the declared area. A built area is measured on
 * the outer face of the walls, so the walls' thickness, which does not scale, is part of the sum.
 */
export function scaleFromArea(
  scene: Scene,
  declaredM2: number,
  kind: NonNullable<Calibration['areaKind']>,
): ScaleResult {
  const { plan } = scene
  if (!plan) return fail('There is no plan to set the scale on', 'area')
  const traced = scene.levels[0]!.rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0)
  if (traced === 0) {
    return fail('Trace at least one room first: the scale is worked out from their area', 'area')
  }
  if (!(declaredM2 > 0)) return fail('The declared area must be more than 0 m²', 'area')
  const k =
    kind === 'built'
      ? scaleForBuiltArea(traced, outerOutline(scene), declaredM2)
      : Math.sqrt(declaredM2 / traced)
  if (k === null) return fail('The walls take more than that area: check the declared area', 'area')
  return apply(
    scene,
    {
      ...withoutReference(plan.calibration),
      metersPerPx: plan.calibration.metersPerPx * k,
      method: 'area',
      areaM2: declaredM2,
      areaKind: kind,
      prov: USER,
    },
    'area',
  )
}
