// "Click inside a closed loop of walls" for the Room tool. Walls become a planar graph (split at
// crossings and T junctions, ends within 1 cm merged); the bounded face that holds the point is
// the room. shortcut: islands (a loop inside a loop) are not subtracted as holes; revisit if
// rooms with pillars need it.
import { polygonArea } from '../scene/geometry'
import type { Point, Room, Scene } from '../scene/schema'
import { centroid } from './tour-start'

const TOL_M = 0.01
const SAME_ROOM_M = 0.05 // two loops with the same area and middle within this are one space
// +-1000 m coordinates in 1 cm cells
const CELL_OFFSET = 200_000
const CELL_SPAN = 1_000_000

const mm = (v: number) => Math.round(v * 1000) / 1000
const dist = (p: Point, q: Point) => Math.sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2)

/** Parameters t in (0,1) along a->b where other walls cross it or end on it. */
function splitParams(a: Point, b: Point, c: Point, d: Point): number[] {
  const [rx, ry] = [b[0] - a[0], b[1] - a[1]]
  const len = Math.sqrt(rx * rx + ry * ry)
  const out: number[] = []
  for (const e of [c, d]) {
    const t = ((e[0] - a[0]) * rx + (e[1] - a[1]) * ry) / (len * len)
    const foot: Point = [a[0] + t * rx, a[1] + t * ry]
    if (t > 0 && t < 1 && dist(e, foot) <= TOL_M) out.push(t)
  }
  const [sx, sy] = [d[0] - c[0], d[1] - c[1]]
  const den = rx * sy - ry * sx
  if (Math.abs(den) > 1e-12) {
    const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
    const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push(t)
  }
  return out
}

function buildGraph(scene: Scene): { nodes: Point[]; adj: Set<number>[] } {
  const segs = scene.levels[0]!.walls.map((w) => [w.a, w.b] as const).filter(
    ([a, b]) => dist(a, b) > TOL_M,
  )
  // every wall as the chain of points where it starts, ends, is crossed or is touched
  const chains = segs.map(([a, b], i) => {
    const ts = segs.flatMap(([c, d], j) => (j === i ? [] : splitParams(a, b, c, d)))
    return [0, ...ts.sort((x, y) => x - y), 1].map((t): Point => [
      a[0] + t * (b[0] - a[0]),
      a[1] + t * (b[1] - a[1]),
    ])
  })
  const all = chains.flat()
  // union-find over points within TOL_M of each other (spatial hash): independent of wall order
  const parent = all.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
  const cells = new Map<number, number[]>()
  const cellKey = (x: number, y: number) => (x + CELL_OFFSET) * CELL_SPAN + y + CELL_OFFSET
  all.forEach((p, i) => {
    const [cx, cy] = [Math.floor(p[0] / TOL_M), Math.floor(p[1] / TOL_M)]
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const near = cells.get(cellKey(cx + dx, cy + dy))
        if (near) {
          for (const j of near) if (dist(all[j]!, p) <= TOL_M) parent[find(i)] = find(j)
        }
      }
    }
    const key = cellKey(cx, cy)
    const cell = cells.get(key)
    if (cell) cell.push(i)
    else cells.set(key, [i])
  })
  const nodeOf = new Map<number, number>()
  const members: Point[][] = []
  const ids = all.map((p, i) => {
    const root = find(i)
    if (!nodeOf.has(root)) nodeOf.set(root, members.push([]) - 1)
    members[nodeOf.get(root)!]!.push(p)
    return nodeOf.get(root)!
  })
  const nodes = members.map((m): Point => [
    m.reduce((s, p) => s + p[0], 0) / m.length,
    m.reduce((s, p) => s + p[1], 0) / m.length,
  ])
  const adj = nodes.map(() => new Set<number>())
  let offset = 0
  for (const chain of chains) {
    for (let k = 1; k < chain.length; k++) {
      const [from, to] = [ids[offset + k - 1]!, ids[offset + k]!]
      if (from === to) continue
      adj[from]!.add(to)
      adj[to]!.add(from)
    }
    offset += chain.length
  }
  return { nodes, adj }
}

function pruneSpurs(adj: Set<number>[]) {
  const stack = adj.flatMap((s, i) => (s.size === 1 ? [i] : []))
  for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
    for (const n of adj[i]!) {
      adj[n]!.delete(i)
      if (adj[n]!.size === 1) stack.push(n)
    }
    adj[i]!.clear()
  }
}

function inside(p: Point, poly: Point[]): boolean {
  let hit = false
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      hit = !hit
    }
  })
  return hit
}

/** Drops vertices that lie on the line between their neighbours. */
function corners(poly: Point[]): Point[] {
  return poly.filter((p, i) => {
    const a = poly[(i + poly.length - 1) % poly.length]!
    const b = poly[(i + 1) % poly.length]!
    const cross = (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])
    return Math.abs(cross) / dist(a, b) > TOL_M
  })
}

/** The real corners, rounded to the millimetre; null when fewer than three are left. */
export function simplePolygon(points: Point[]): Point[] | null {
  const ring = corners(points).map((p): Point => [mm(p[0]), mm(p[1])])
  return ring.length < 3 ? null : ring
}

type Face = { points: Point[]; area: number; simple: boolean }

/** Every bounded face of the wall graph, counter-clockwise; `simple` is false when it walks a node twice. */
function faces(scene: Scene): Face[] {
  const { nodes, adj } = buildGraph(scene)
  pruneSpurs(adj)
  // neighbours of each node counter-clockwise; the next edge of u -> v is the one just before
  // v -> u in that order (the first turn clockwise)
  const around = adj.map((set, v) =>
    [...set].sort(
      (p, q) =>
        Math.atan2(nodes[p]![1] - nodes[v]![1], nodes[p]![0] - nodes[v]![0]) -
        Math.atan2(nodes[q]![1] - nodes[v]![1], nodes[q]![0] - nodes[v]![0]),
    ),
  )
  const count = nodes.length
  const seen = new Set<number>()
  const out: Face[] = []
  for (const [u0, set] of adj.entries()) {
    for (const v0 of set) {
      if (seen.has(u0 * count + v0)) continue
      const cycle: number[] = []
      for (let [u, v] = [u0, v0]; !seen.has(u * count + v);) {
        seen.add(u * count + v)
        cycle.push(u)
        const ring = around[v]!
        const w = ring[(ring.indexOf(u) + ring.length - 1) % ring.length]!
        ;[u, v] = [v, w]
      }
      const poly = cycle.map((i) => nodes[i]!)
      const signed = poly.reduce((sum, p, i) => {
        const q = poly[(i + 1) % poly.length]!
        return sum + p[0] * q[1] - q[0] * p[1]
      }, 0)
      // negative: the outside of a loop
      if (signed > 0) {
        out.push({ points: poly, area: signed / 2, simple: new Set(cycle).size === cycle.length })
      }
    }
  }
  return out
}

/** The polygon (on the wall axes, counter-clockwise) of the closed loop that holds `point`. */
export function roomPolygonAt(scene: Scene, point: Point): Point[] | null {
  const holding = faces(scene).filter((f) => inside(point, f.points))
  const best = holding.reduce<Face | null>((a, f) => (a && a.area <= f.area ? a : f), null)
  // a cycle that walks a node twice (a bridge to an island) is not a simple room
  return best?.simple ? simplePolygon(best.points) : null
}

/** The room that already is this space (same area, same middle), or null. */
export function existingRoomAt(scene: Scene, polygon: Point[]): Room | null {
  const [area, [cx, cy]] = [polygonArea(polygon), centroid(polygon)]
  return (
    scene.levels[0]!.rooms.find((r) => {
      const [x, y] = centroid(r.polygon)
      return (
        Math.abs(polygonArea(r.polygon) - area) <= 0.01 * area &&
        Math.hypot(x - cx, y - cy) <= SAME_ROOM_M
      )
    }) ?? null
  )
}

/** The closed loops of walls that are not a room yet: what "Add room" can offer. */
export function enclosedSpaces(scene: Scene): Point[][] {
  return faces(scene)
    .filter((f) => f.simple)
    .map((f) => simplePolygon(f.points))
    .filter((polygon): polygon is Point[] => polygon !== null)
    .filter((polygon) => existingRoomAt(scene, polygon) === null)
}

const orient = (a: Point, b: Point, c: Point) =>
  Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
const onSegment = (a: Point, b: Point, p: Point) =>
  Math.min(a[0], b[0]) <= p[0] &&
  p[0] <= Math.max(a[0], b[0]) &&
  Math.min(a[1], b[1]) <= p[1] &&
  p[1] <= Math.max(a[1], b[1])

function segmentsMeet(a: Point, b: Point, c: Point, d: Point): boolean {
  const [o1, o2, o3, o4] = [orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)]
  if (o1 !== o2 && o3 !== o4) return true
  return (
    (o1 === 0 && onSegment(a, b, c)) ||
    (o2 === 0 && onSegment(a, b, d)) ||
    (o3 === 0 && onSegment(c, d, a)) ||
    (o4 === 0 && onSegment(c, d, b))
  )
}

/** True when two edges that are not neighbours meet: the backend rejects it as not simple. */
export function selfIntersects(polygon: Point[]): boolean {
  const n = polygon.length
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue // the closing edge touches the first by definition
      if (segmentsMeet(polygon[i]!, polygon[(i + 1) % n]!, polygon[j]!, polygon[(j + 1) % n]!))
        return true
    }
  }
  return false
}
