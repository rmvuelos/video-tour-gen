// Where the tour starts by default (escena canónica §3.10): the centroid of the largest room, and
// always inside it, because the backend rejects a start outside every room (tour_start_outside_room).
import { polygonArea } from '../scene/geometry'
import type { Point } from '../scene/schema'

const EPS_M = 0.001 // the backend's own tolerance
const mm = (v: number) => Math.round(v * 1000) / 1000

function edgeDistance(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const len2 = dx * dx + dy * dy
  const t =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** Inside the polygon or within 1 mm of its boundary. */
export function pointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  let inside = false
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!
    const b = polygon[(i + 1) % polygon.length]!
    if (edgeDistance(p, a, b) <= EPS_M) return true
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside
    }
  }
  return inside
}

export function centroid(polygon: readonly Point[]): Point {
  let [twice, cx, cy] = [0, 0, 0]
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!
    const cross = a[0] * b[1] - b[0] * a[1]
    twice += cross
    cx += (a[0] + b[0]) * cross
    cy += (a[1] + b[1]) * cross
  })
  return [cx / (3 * twice), cy / (3 * twice)]
}

/** Midpoint of the longest stretch of the horizontal line y that lies inside the polygon. */
function longestChordMiddle(polygon: readonly Point[], y: number): Point | null {
  const xs: number[] = []
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!
    if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
  })
  xs.sort((p, q) => p - q)
  let best: Point | null = null
  let bestLength = 0
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const [from, to] = [xs[i]!, xs[i + 1]!]
    if (to - from > bestLength) [best, bestLength] = [[(from + to) / 2, y], to - from]
  }
  return best
}

export function defaultTourStart(rooms: readonly { polygon: readonly Point[] }[]): Point | null {
  const largestFirst = rooms
    .map((room) => ({ polygon: room.polygon, area: polygonArea(room.polygon) }))
    .filter((room) => room.area > 0)
    .sort((a, b) => b.area - a.area)
  for (const { polygon } of largestFirst) {
    const middle = centroid(polygon)
    const point = pointInPolygon(middle, polygon) ? middle : longestChordMiddle(polygon, middle[1])
    if (point) return [mm(point[0]), mm(point[1])]
  }
  return null
}
