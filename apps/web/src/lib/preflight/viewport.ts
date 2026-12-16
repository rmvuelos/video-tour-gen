// Pure zoom, pan and fit of the canvas: the view is the SVG viewBox in plan pixels. Its aspect is
// always the canvas's own, so the SVG never letterboxes and a screen fraction maps straight to a
// plan point. Points on screen are fractions (0..1) of the canvas width and height.
export type View = { x: number; y: number; w: number; h: number }
export type Frame = { content: { w: number; h: number }; aspect: number }
type Fraction = readonly [number, number]

const MARGIN = 0.04 // of the plan, on each side, when fitted
const ZOOM_IN_MAX = 20
const ZOOM_OUT_MAX = 2

/** The whole plan, centred, in a view of the canvas's aspect. */
export function fit({ content, aspect }: Frame): View {
  const wide = content.w * (1 + 2 * MARGIN)
  const tall = content.h * (1 + 2 * MARGIN)
  const w = Math.max(wide, tall * aspect)
  const h = w / aspect
  return { x: (content.w - w) / 2, y: (content.h - h) / 2, w, h }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The centre may reach the edge of the plan, never leave it: the plan cannot be lost. */
function around(centerX: number, centerY: number, w: number, frame: Frame): View {
  const h = w / frame.aspect
  const cx = clamp(centerX, 0, frame.content.w)
  const cy = clamp(centerY, 0, frame.content.h)
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

/** `factor` above 1 zooms in. The point at (fx, fy) stays under the pointer. */
export function zoomAt(view: View, factor: number, fx: number, fy: number, frame: Frame): View {
  if (!(factor > 0) || !Number.isFinite(factor)) return view
  const base = fit(frame).w
  const w = clamp(view.w / factor, base / ZOOM_IN_MAX, base * ZOOM_OUT_MAX)
  const [px, py] = [view.x + fx * view.w, view.y + fy * view.h]
  const h = w / frame.aspect
  return around(px - fx * w + w / 2, py - fy * h + h / 2, w, frame)
}

/** Drags the plan by (dx, dy) of the canvas size: the view goes the other way. */
export function panBy(view: View, dx: number, dy: number, frame: Frame): View {
  return around(view.x - dx * view.w + view.w / 2, view.y - dy * view.h + view.h / 2, view.w, frame)
}

export function centerOn(view: View, point: Fraction, frame: Frame): View {
  return around(point[0], point[1], view.w, frame)
}

/** The same centre and width after the canvas changed shape. */
export function reaspect(view: View, aspect: number): View {
  if (Math.abs(view.w / view.h - aspect) < 1e-9) return view
  const h = view.w / aspect
  return { x: view.x, y: view.y + view.h / 2 - h / 2, w: view.w, h }
}

/** Two fingers moved from (a0, b0) to (a1, b1): zoom by their spread, pan by their middle. */
export function pinch(
  view: View,
  a0: Fraction,
  b0: Fraction,
  a1: Fraction,
  b1: Fraction,
  frame: Frame,
): View {
  const before = Math.hypot(b0[0] - a0[0], b0[1] - a0[1])
  if (before === 0) return view
  const k = Math.hypot(b1[0] - a1[0], b1[1] - a1[1]) / before
  const [m0, m1] = [
    [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2],
    [(a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2],
  ]
  return panBy(zoomAt(view, k, m0[0]!, m0[1]!, frame), m1[0]! - m0[0]!, m1[1]! - m0[1]!, frame)
}
