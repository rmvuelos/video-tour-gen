// Placing a door or a window on a wall: where it goes and whether it fits.
import type { Opening, Point, Scene } from '../scene/schema'
import { DEFAULT_SIZE } from './editor'
import { nearestWall } from './hit'
import { validateNewOpening } from './limits'

type Kind = Extract<Opening['type'], 'door' | 'window'>
export type Placement =
  { ok: true; wallId: string; offsetM: number } | { ok: false; message: string }

const STEP_M = 0.05
const mm = (v: number) => Math.round(v * 1000) / 1000

const fits = (scene: Scene, wallId: string, kind: Kind, offsetM: number) =>
  validateNewOpening(scene, wallId, { ...DEFAULT_SIZE[kind], offsetM }) === null

/** Where a click on the plan puts a door or window: along the wall under it, held inside it. */
export function placeOpening(scene: Scene, p: Point, tolM: number, kind: Kind): Placement {
  const hit = nearestWall(scene, p, tolM)
  if (!hit) return { ok: false, message: `Click on a wall to place a ${kind}` }
  const { wall, along } = hit
  const half = DEFAULT_SIZE[kind].widthM / 2
  const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
  const offsetM = mm(Math.min(Math.max(along, half), length - half))
  if (length < 2 * half || !fits(scene, wall.id, kind, offsetM)) {
    return { ok: false, message: `No room for a ${kind} there` }
  }
  return { ok: true, wallId: wall.id, offsetM }
}

/** The free place nearest to the middle of the wall, for the inspector's Add door and window. */
export function freeOffset(scene: Scene, wallId: string, kind: Kind): number | null {
  const wall = scene.levels[0]!.walls.find((w) => w.id === wallId)
  if (!wall) return null
  const half = DEFAULT_SIZE[kind].widthM / 2
  const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
  for (let k = 0; k * STEP_M <= length / 2; k++) {
    for (const sign of [1, -1]) {
      const offsetM = mm(length / 2 + sign * k * STEP_M)
      if (offsetM >= half && offsetM <= length - half && fits(scene, wallId, kind, offsetM)) {
        return offsetM
      }
    }
  }
  return null
}
