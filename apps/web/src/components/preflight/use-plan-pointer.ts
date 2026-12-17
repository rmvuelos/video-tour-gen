import type { RefObject } from 'react'
import { pxToM } from '../../lib/scene/geometry'
import type { Calibration, Point } from '../../lib/scene/schema'
import type { View } from '../../lib/preflight/viewport'
import type { Size } from '../../lib/use-element-size'

type Cal = Pick<Calibration, 'metersPerPx' | 'originPx'>
export const roundMm = (p: Point): Point => [
  Math.round(p[0] * 1000) / 1000,
  Math.round(p[1] * 1000) / 1000,
]

/** Pointer position on the screen to metres on the plan, and the size of a screen pixel in metres. */
export function usePlanPointer(
  ref: RefObject<HTMLElement | null>,
  view: View,
  size: Size,
  calibration: Cal,
) {
  const metresPerScreenPx = (view.w / size.width) * calibration.metersPerPx
  /** Pixel of the plan image under the pointer, not rounded. */
  const toPlanPx = (e: { clientX: number; clientY: number }): Point => {
    const rect = ref.current?.getBoundingClientRect()
    const [w, h] = [rect?.width || size.width, rect?.height || size.height]
    const [fx, fy] = [(e.clientX - (rect?.left ?? 0)) / w, (e.clientY - (rect?.top ?? 0)) / h]
    return [view.x + fx * view.w, view.y + fy * view.h]
  }
  const toMetres = (e: { clientX: number; clientY: number }): Point =>
    roundMm(pxToM(toPlanPx(e), calibration))
  return { toMetres, toPlanPx, metresPerScreenPx }
}
