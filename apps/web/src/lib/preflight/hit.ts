// Which wall or wall end is under a point (metres): the geometry behind the pointer tools.
import type { Point, Scene, Wall } from '../scene/schema'

export type WallHit = {
  wall: Wall
  /** metres from wall.a, along the axis */ along: number
  distance: number
}

/** The wall closest to `p` whose body (or `tolM`, if wider) reaches it; null when none does. */
export function nearestWall(scene: Scene, p: Point, tolM: number): WallHit | null {
  let best: WallHit | null = null
  for (const wall of scene.levels[0]!.walls) {
    const [dx, dy] = [wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]]
    const length = Math.hypot(dx, dy)
    const t =
      length === 0
        ? 0
        : Math.min(
            Math.max(((p[0] - wall.a[0]) * dx + (p[1] - wall.a[1]) * dy) / length ** 2, 0),
            1,
          )
    const distance = Math.hypot(p[0] - (wall.a[0] + t * dx), p[1] - (wall.a[1] + t * dy))
    if (distance <= Math.max(tolM, wall.thicknessM / 2) && (!best || distance < best.distance)) {
      best = { wall, along: t * length, distance }
    }
  }
  return best
}

/** The end of `wall` within `tolM` of `p` (the closer one when both are), or null. */
export function nearestEnd(wall: Wall, p: Point, tolM: number): 'a' | 'b' | null {
  const [da, db] = [
    Math.hypot(p[0] - wall.a[0], p[1] - wall.a[1]),
    Math.hypot(p[0] - wall.b[0], p[1] - wall.b[1]),
  ]
  if (Math.min(da, db) > tolM) return null
  return da <= db ? 'a' : 'b'
}

/** The scene without one wall, so a dragged wall does not snap to itself. */
export function withoutWall(scene: Scene, id: string): Scene {
  const level = scene.levels[0]!
  const walls = level.walls.filter((w) => w.id !== id)
  return walls.length === level.walls.length ? scene : { ...scene, levels: [{ ...level, walls }] }
}
