// The outer face of the flat, for a declared "built" area (D-29, escena canónica §310): the area
// measured outside the walls is the rooms plus half a wall all around.
import type { Point, Scene } from '../scene/schema'

type Edge = { a: Point; b: Point; room: number }

const length = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
const SAME_LINE_M = 0.001

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
  const t = len2 === 0 ? 0 : ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len2
  const c = Math.min(1, Math.max(0, t))
  return length(p, [a[0] + c * (b[0] - a[0]), a[1] + c * (b[1] - a[1])])
}

/**
 * Perimeter (m) of the union of the rooms, and the mean half thickness of the walls along it.
 * shortcut: an edge is inside when its middle lies on an edge of another room, so a partly
 * shared edge may be misjudged; fine for rectilinear flats, revisit for odd ones.
 */
export function outerOutline(scene: Scene): { perimeterM: number; halfThicknessM: number } {
  const level = scene.levels[0]!
  const edges: Edge[] = level.rooms.flatMap(({ polygon }, room) =>
    polygon.map((a, i) => ({ a, b: polygon[(i + 1) % polygon.length]!, room })),
  )
  const outer = edges.filter((e) => {
    const mid: Point = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]
    return !edges.some((o) => o.room !== e.room && distanceToSegment(mid, o.a, o.b) <= SAME_LINE_M)
  })
  const perimeterM = outer.reduce((sum, e) => sum + length(e.a, e.b), 0)
  const along = level.walls.filter((w) => {
    const mid: Point = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]
    return outer.some((e) => distanceToSegment(mid, e.a, e.b) <= w.thicknessM / 2 + 0.01)
  })
  const half = along.reduce((sum, w) => sum + w.thicknessM / 2, 0)
  return { perimeterM, halfThicknessM: along.length === 0 ? 0 : half / along.length }
}

/**
 * The factor k that makes the outer area equal `builtM2`, given the rooms add up to `roomsM2` now:
 * k²·A + k·P·d + 4d² = built, because the thickness does not scale with k. Null when no k does.
 */
export function scaleForBuiltArea(
  roomsM2: number,
  { perimeterM: p, halfThicknessM: d }: ReturnType<typeof outerOutline>,
  builtM2: number,
): number | null {
  const discriminant = (p * d) ** 2 - 4 * roomsM2 * (4 * d * d - builtM2)
  if (discriminant < 0) return null
  const k = (-p * d + Math.sqrt(discriminant)) / (2 * roomsM2)
  return k > 0 ? k : null
}
