// Moving and deleting the selected element from the keyboard: pure, they only build the action.
import type { Point, Scene } from '../scene/schema'
import type { EditorAction, EditorState } from './editor'
import { pointInPolygon } from './tour-start'

type Selection = EditorState['selection']

export const STEP_M = 0.05
export const BIG_STEP_M = 0.5
const MAX_COORD = 1000

const mm = (v: number) => Math.round(v * 1000) / 1000
const shift = (p: Point, dx: number, dy: number): Point => [mm(p[0] + dx), mm(p[1] + dy)]
const inPlane = (points: Point[]) => points.every((p) => p.every((v) => Math.abs(v) <= MAX_COORD))

/** The action that moves the selected element by (dx, dy) metres, or null if it cannot go there. */
export function nudge(
  scene: Scene,
  selection: Selection,
  dx: number,
  dy: number,
): EditorAction | null {
  if (selection === null) return null
  const level = scene.levels[0]!
  if (selection.kind === 'wall') {
    const wall = level.walls.find((w) => w.id === selection.id)
    if (!wall) return null
    const [a, b] = [shift(wall.a, dx, dy), shift(wall.b, dx, dy)]
    return inPlane([a, b]) ? { type: 'moveWall', id: wall.id, a, b } : null
  }
  if (selection.kind === 'room') {
    const room = level.rooms.find((r) => r.id === selection.id)
    if (!room) return null
    const polygon = room.polygon.map((p) => shift(p, dx, dy))
    return inPlane(polygon) ? { type: 'updateRoom', id: room.id, patch: { polygon } } : null
  }
  if (selection.kind === 'opening') {
    const wall = level.walls.find((w) => w.openings.some((o) => o.id === selection.id))
    const opening = wall?.openings.find((o) => o.id === selection.id)
    if (!wall || !opening) return null
    const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
    const along = (dx * (wall.b[0] - wall.a[0]) + dy * (wall.b[1] - wall.a[1])) / length
    const half = opening.widthM / 2
    const offsetM = mm(Math.min(Math.max(opening.offsetM + along, half), length - half))
    return offsetM === opening.offsetM
      ? null
      : { type: 'updateOpening', id: opening.id, patch: { offsetM } }
  }
  if (selection.kind === 'start') {
    const { start } = scene.tour
    const position = shift(start.position, dx, dy)
    // the backend rejects a start outside every room
    return level.rooms.some((r) => pointInPolygon(position, r.polygon))
      ? { type: 'setTourStart', position, yawDeg: start.yawDeg }
      : null
  }
  return null
}

const NAMES = { wall: 'Wall', opening: 'Opening', room: 'Room' } as const

/** What Delete does to the selection, and the name to announce; null for what cannot be deleted. */
export function removal(selection: Selection): { action: EditorAction; name: string } | null {
  if (selection === null) return null
  const { kind, id } = selection
  if (kind === 'wall') return { action: { type: 'deleteWall', id }, name: NAMES.wall }
  if (kind === 'opening') return { action: { type: 'deleteOpening', id }, name: NAMES.opening }
  if (kind === 'room') return { action: { type: 'deleteRoom', id }, name: NAMES.room }
  return null
}
