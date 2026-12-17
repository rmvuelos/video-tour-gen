// What the inspector lets a number be: the ranges of the scene schema plus the semantic rules of
// the backend (services/backend/app/scene/validation.py), so a typed value is refused here and
// not with a 422 on save. Each validator returns the message to show, or null when it is fine.
import { polygonArea } from '../scene/geometry'
import type { Opening, Point, Scene } from '../scene/schema'
import { selfIntersects } from './regions'
import { pointInPolygon } from './tour-start'

const EPS = 0.001 // the backend's tolerance, in metres
export const MIN_WALL_M = 0.05
/** What the backend refuses beyond (services/backend/app/scene/validation.py), in one place. */
export const LIMITS = { vertices: 200, rooms: 100, walls: 500, openingsPerWall: 20, coord: 1000 }
const MAX_COORD = LIMITS.coord
export const MIN_ROOM_M2 = 0.5

type Bounds = { min: number; max: number; openMin?: boolean }
const BOUNDS = {
  thicknessM: { min: 0.05, max: 1 },
  wallHeightM: { min: 2, max: 5 },
  widthM: { min: 0, max: 10, openMin: true },
  heightM: { min: 0, max: 5, openMin: true },
  sillM: { min: 0, max: 5 },
  offsetM: { min: 0, max: MAX_COORD },
} as const satisfies Record<string, Bounds>

const outside = (v: number, { min, max, openMin }: Bounds) =>
  v > max || (openMin ? v <= min : v < min)
const rangeText = ({ min, max, openMin }: Bounds) =>
  openMin ? `More than ${min} and up to ${max} m` : `Between ${min} and ${max} m`
const range = (v: number | undefined, bounds: Bounds) =>
  v !== undefined && outside(v, bounds) ? rangeText(bounds) : null

/** One plain number, with a dot or a comma for the decimals; null for anything else. */
export function parseNumber(text: string): number | null {
  const clean = text.trim().replace(',', '.').replace('\u2212', '-')
  return /^-?(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : null
}

const findOpening = (scene: Scene, id: string) => {
  for (const wall of scene.levels[0]!.walls) {
    const opening = wall.openings.find((o) => o.id === id)
    if (opening) return { wall, opening }
  }
  return null
}

const wallLength = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
const span = (o: Pick<Opening, 'offsetM' | 'widthM'>): [number, number] => [
  o.offsetM - o.widthM / 2,
  o.offsetM + o.widthM / 2,
]

type Span = Pick<Opening, 'offsetM' | 'widthM' | 'heightM' | 'sillM'>

function fitProblem(openings: Span[], length: number, height: number) {
  for (const o of openings) {
    const [start, end] = span(o)
    if (start < -EPS || end > length + EPS) return 'The opening would leave the wall'
    if (o.sillM + o.heightM > height + EPS) return 'The opening would be taller than the wall'
  }
  return null
}

function overlapProblem(openings: Span[]) {
  const spans = openings.map(span)
  const overlap = spans.some(([s, e], j) =>
    spans.some(([s2, e2], i) => i < j && s < e2 - EPS && s2 < e - EPS),
  )
  return overlap ? 'The opening would overlap another one' : null
}

/** The wall as it would be with `patch`: the first thing wrong with it, or null. */
export function validateWall(
  scene: Scene,
  id: string,
  patch: { a?: Point; b?: Point; thicknessM?: number; heightM?: number },
): string | null {
  const wall = scene.levels[0]!.walls.find((w) => w.id === id)
  if (!wall) return null
  const [a, b] = [patch.a ?? wall.a, patch.b ?? wall.b]
  const problem =
    range(patch.thicknessM, BOUNDS.thicknessM) ?? range(patch.heightM, BOUNDS.wallHeightM)
  if (problem) return problem
  if ([...a, ...b].some((v) => Math.abs(v) > MAX_COORD))
    return `Within ${MAX_COORD} m of the origin`
  const length = wallLength(a, b)
  if (length < MIN_WALL_M - 1e-9) return `At least ${MIN_WALL_M} m long`
  const height = patch.heightM ?? wall.heightM ?? scene.levels[0]!.heightM
  return fitProblem(wall.openings, length, height)
}

/** The opening as it would be with `patch`, on its wall. */
export function validateOpening(
  scene: Scene,
  id: string,
  patch: Partial<Pick<Opening, 'widthM' | 'heightM' | 'sillM' | 'offsetM'>>,
): string | null {
  const found = findOpening(scene, id)
  if (!found) return null
  const { wall } = found
  const problem =
    range(patch.widthM, BOUNDS.widthM) ??
    range(patch.heightM, BOUNDS.heightM) ??
    range(patch.sillM, BOUNDS.sillM) ??
    range(patch.offsetM, BOUNDS.offsetM)
  if (problem) return problem
  const openings = wall.openings.map((o) => (o.id === id ? { ...o, ...patch } : o))
  const height = wall.heightM ?? scene.levels[0]!.heightM
  return fitProblem(openings, wallLength(wall.a, wall.b), height) ?? overlapProblem(openings)
}

/** The wall height of the level: the walls that follow it must still hold their openings. */
export function validateLevelHeight(scene: Scene, heightM: number): string | null {
  const problem = range(heightM, BOUNDS.wallHeightM)
  if (problem) return problem
  const tooTall = scene.levels[0]!.walls.some(
    (w) => w.heightM === undefined && w.openings.some((o) => o.sillM + o.heightM > heightM + EPS),
  )
  return tooTall ? 'An opening would be taller than the wall' : null
}

export const validateRoomName = (name: string) =>
  name.length > 60 ? 'At most 60 characters' : null

/** A wall that does not exist yet: inside the plane and long enough. */
export function validateNewWall(scene: Scene, a: Point, b: Point): string | null {
  if (scene.levels[0]!.walls.length >= LIMITS.walls) return `At most ${LIMITS.walls} walls`
  if ([...a, ...b].some((v) => Math.abs(v) > MAX_COORD))
    return `Within ${MAX_COORD} m of the origin`
  return wallLength(a, b) < MIN_WALL_M - 1e-9 ? `At least ${MIN_WALL_M} m long` : null
}

/** An outline a room may have, new or edited: the first thing wrong with it, or null. */
export function validateRoomOutline(polygon: Point[]): string | null {
  if (polygon.length < 3) return 'A room needs at least three corners'
  if (polygon.length > LIMITS.vertices) return `At most ${LIMITS.vertices} corners`
  if (polygon.some((p) => p.some((v) => Math.abs(v) > MAX_COORD)))
    return `Within ${MAX_COORD} m of the origin`
  if (selfIntersects(polygon)) return 'The outline crosses itself'
  return polygonArea(polygon) < MIN_ROOM_M2
    ? `Too small: a room needs at least ${MIN_ROOM_M2} m²`
    : null
}

/** A room with this outline, new: the first thing wrong with it, or null. */
export function validateNewRoom(scene: Scene, polygon: Point[]): string | null {
  if (scene.levels[0]!.rooms.length >= LIMITS.rooms) return `At most ${LIMITS.rooms} rooms`
  return validateRoomOutline(polygon)
}

/** An opening that does not exist yet, on the wall `wallId`. */
export function validateNewOpening(scene: Scene, wallId: string, candidate: Span): string | null {
  const wall = scene.levels[0]!.walls.find((w) => w.id === wallId)
  if (!wall) return 'Wall not found'
  if (wall.openings.length >= LIMITS.openingsPerWall) {
    return `At most ${LIMITS.openingsPerWall} openings per wall`
  }
  const openings = [...wall.openings, candidate]
  const height = wall.heightM ?? scene.levels[0]!.heightM
  return fitProblem(openings, wallLength(wall.a, wall.b), height) ?? overlapProblem(openings)
}

/** The tour start must be inside a room, or the backend answers tour_start_outside_room. */
export function validateStart(scene: Scene, position: Point): string | null {
  if (position.some((v) => Math.abs(v) > MAX_COORD)) return `Within ${MAX_COORD} m of the origin`
  return scene.levels[0]!.rooms.some((r) => pointInPolygon(position, r.polygon))
    ? null
    : 'The tour must start inside a room'
}
