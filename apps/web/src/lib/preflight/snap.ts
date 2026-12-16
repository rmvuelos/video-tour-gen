// Magnetism for the plan editor, in metres. Priority: wall end > wall axis > 90/45 deg from the
// previous point > 5 cm grid. The caller skips it while Alt is held.
import type { Point, Scene } from '../scene/schema'

export type SnapKind = 'endpoint' | 'axis' | 'angle' | 'grid'
export type Snap = { point: Point; kind: SnapKind; wallId?: string }
export type SnapOptions = { radiusM: number; from?: Point; gridM?: number }

const GRID_M = 0.05
const ANGLE_STEP = Math.PI / 4
const round = (v: number) => Number(v.toFixed(6))
const roundPoint = (x: number, y: number): Point => [round(x), round(y)]

export function snapPoint(point: Point, scene: Scene, opts: SnapOptions): Snap {
  const { radiusM, from, gridM = GRID_M } = opts
  const walls = scene.levels[0]!.walls
  const [px, py] = point

  let end: Point | null = null
  let endDist = radiusM
  let axis: Snap | null = null
  let axisDist = radiusM
  for (const wall of walls) {
    for (const e of [wall.a, wall.b]) {
      const d = Math.hypot(px - e[0], py - e[1])
      if (d <= endDist) [end, endDist] = [e, d]
    }
    const [dx, dy] = [wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]]
    const len2 = dx * dx + dy * dy
    if (len2 === 0) continue
    const t = ((px - wall.a[0]) * dx + (py - wall.a[1]) * dy) / len2
    if (t < 0 || t > 1) continue
    const foot = roundPoint(wall.a[0] + t * dx, wall.a[1] + t * dy)
    const d = Math.hypot(px - foot[0], py - foot[1])
    if (d <= axisDist) [axis, axisDist] = [{ point: foot, kind: 'axis', wallId: wall.id }, d]
  }
  if (end) return { point: end, kind: 'endpoint' }
  if (axis) return axis

  if (from) {
    const [vx, vy] = [px - from[0], py - from[1]]
    const length = Math.hypot(vx, vy)
    if (length > 0) {
      const theta = Math.round(Math.atan2(vy, vx) / ANGLE_STEP) * ANGLE_STEP
      const [ux, uy] = [Math.cos(theta), Math.sin(theta)]
      const along = vx * ux + vy * uy
      if (along > 0 && Math.abs(vx * uy - vy * ux) <= radiusM) {
        const snapped = Math.round(along / gridM) * gridM
        return { point: roundPoint(from[0] + ux * snapped, from[1] + uy * snapped), kind: 'angle' }
      }
    }
  }
  return {
    point: roundPoint(Math.round(px / gridM) * gridM, Math.round(py / gridM) * gridM),
    kind: 'grid',
  }
}
