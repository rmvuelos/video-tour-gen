import type { WallInput } from './types'

export interface WallSegment {
  kind: 'solid' | 'sill' | 'lintel'
  /** Along the axis a -> b, in metres from `a`. */
  u0: number
  u1: number
  /** Height range, in metres above the level floor. */
  y0: number
  y1: number
}

export const EPS = 0.001

// Splits a wall into boxes around its openings (no CSG): full-height pieces between openings,
// a sill block under windows and a lintel above every opening. The ends grow by half the
// thickness so perpendicular walls meet without a notch at the outer corner.
// shortcut: no mitering, T-junctions overlap by up to half a thickness; upgrade if it shows.
export function wallSegments(wall: WallInput, heightM: number): WallSegment[] {
  const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
  const half = wall.thicknessM / 2
  const segments: WallSegment[] = []
  const solid = (u0: number, u1: number) => {
    if (u1 - u0 > EPS) segments.push({ kind: 'solid', u0, u1, y0: 0, y1: heightM })
  }

  let cursor = -half
  for (const o of [...wall.openings].sort((p, q) => p.offsetM - q.offsetM)) {
    const u0 = o.offsetM - o.widthM / 2
    const u1 = o.offsetM + o.widthM / 2
    solid(cursor, u0)
    if (o.sillM > EPS) segments.push({ kind: 'sill', u0, u1, y0: 0, y1: o.sillM })
    const top = o.sillM + o.heightM
    if (heightM - top > EPS) segments.push({ kind: 'lintel', u0, u1, y0: top, y1: heightM })
    cursor = Math.max(cursor, u1)
  }
  solid(cursor, length + half)
  return segments
}
