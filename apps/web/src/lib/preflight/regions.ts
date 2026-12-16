// "Click inside a closed loop of walls" for the Room tool. Walls become a planar graph (split at
// crossings and T junctions, ends within 1 cm merged); the bounded face that holds the point is
// the room. shortcut: islands (a loop inside a loop) are not subtracted as holes; revisit if
// rooms with pillars need it.
import { polygonArea } from '../scene/geometry'
import type { Point, Scene } from '../scene/schema'

const TOL_M = 0.01

const dist = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1])

/** Parameters t in (0,1) along a->b where other walls cross it or end on it. */
function splitParams(a: Point, b: Point, c: Point, d: Point): number[] {
  const [rx, ry] = [b[0] - a[0], b[1] - a[1]]
  const len = Math.hypot(rx, ry)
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
  const nodes: Point[] = []
  const adj: Set<number>[] = []
  const node = (p: Point) => {
    let i = nodes.findIndex((n) => dist(n, p) <= TOL_M)
    if (i < 0) {
      i = nodes.push(p) - 1
      adj.push(new Set())
    }
    return i
  }
  segs.forEach(([a, b], i) => {
    const ts = segs.flatMap(([c, d], j) => (j === i ? [] : splitParams(a, b, c, d)))
    const pts = [0, ...ts.sort((x, y) => x - y), 1].map((t): Point => [
      a[0] + t * (b[0] - a[0]),
      a[1] + t * (b[1] - a[1]),
    ])
    const ids = pts.map(node)
    ids.slice(1).forEach((to, k) => {
      const from = ids[k]!
      if (from === to) return
      adj[from]!.add(to)
      adj[to]!.add(from)
    })
  })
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

/** The polygon (on the wall axes, counter-clockwise) of the closed loop that holds `point`. */
export function roomPolygonAt(scene: Scene, point: Point): Point[] | null {
  const { nodes, adj } = buildGraph(scene)
  pruneSpurs(adj)
  const angle = (u: number, v: number) =>
    Math.atan2(nodes[v]![1] - nodes[u]![1], nodes[v]![0] - nodes[u]![0])
  const seen = new Set<string>()
  let best: Point[] | null = null
  let bestArea = Infinity
  for (const [u0, set] of adj.entries()) {
    for (const v0 of set) {
      if (seen.has(`${u0}>${v0}`)) continue
      const cycle: number[] = []
      for (let [u, v] = [u0, v0]; !seen.has(`${u}>${v}`);) {
        seen.add(`${u}>${v}`)
        cycle.push(u)
        // next edge: the neighbour of v that comes first clockwise after the way back to u
        const back = angle(v, u)
        const turn = (w: number) =>
          (((back - angle(v, w)) % (2 * Math.PI)) + 4 * Math.PI) % (2 * Math.PI)
        const w = [...adj[v]!].filter((n) => n !== u).sort((p, q) => turn(p) - turn(q))[0] ?? u
        ;[u, v] = [v, w]
      }
      const poly = cycle.map((i) => nodes[i]!)
      const area = polygonArea(poly)
      const ccw = poly.reduce((s, p, i) => {
        const q = poly[(i + 1) % poly.length]!
        return s + p[0] * q[1] - q[0] * p[1]
      }, 0)
      if (ccw > 0 && area < bestArea && inside(point, poly)) [best, bestArea] = [poly, area]
    }
  }
  return best && corners(best)
}
