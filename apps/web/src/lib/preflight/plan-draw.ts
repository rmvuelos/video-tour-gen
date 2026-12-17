// Draw model of the 2D canvas: the scene turned into pixel outlines of the plan image, nothing
// React or DOM. Walls stay as pieces around their openings (wallSegments, shared with the 3D).
import { mToPx, polygonArea } from '../scene/geometry'
import type { Calibration, Opening, Point, Prov, Scene } from '../scene/schema'
import { wallSegments } from '../scene3d/wall-segments'
import { REVIEW_BELOW } from './approval'
import { centroid } from './tour-start'

type Cal = Pick<Calibration, 'metersPerPx' | 'originPx'>

/** 1 m = 200 px: used when the scene has no plan to calibrate against. */
export const DEFAULT_METERS_PER_PX = 0.005

/** `calibrated` is false when the scale is a guess (no plan, or the `assumed` method). */
export function effectiveCalibration(
  scene: Scene,
  heightPx: number,
): { calibration: Cal; calibrated: boolean } {
  const { plan } = scene
  if (!plan) {
    return {
      calibration: { metersPerPx: DEFAULT_METERS_PER_PX, originPx: [0, heightPx] },
      calibrated: false,
    }
  }
  const { metersPerPx, originPx, method } = plan.calibration
  return { calibration: { metersPerPx, originPx }, calibrated: method !== 'assumed' }
}

/** confirmed: the person made or confirmed it; review: read with low confidence. */
export type Tone = 'confirmed' | 'detected' | 'review'

export function toneOf(prov: Prov): Tone {
  if (prov.source === 'user') return 'confirmed'
  const read = prov.source === 'detected' || prov.source === 'estimated'
  return read && prov.confidence !== undefined && prov.confidence < REVIEW_BELOW
    ? 'review'
    : 'detected'
}

export type OpeningDraw = { id: string; type: Opening['type']; tone: Tone; lines: [Point, Point][] }
export type WallDraw = {
  id: string
  tone: Tone
  axis: [Point, Point]
  pieces: Point[][]
  openings: OpeningDraw[]
}
export type RoomDraw = {
  id: string
  tone: Tone
  name: string
  points: Point[]
  centroid: Point
  areaM2: number
  fill: string | null
}
export type PlanDraw = {
  walls: WallDraw[]
  rooms: RoomDraw[]
  pins: { number: number; px: Point }[]
  start: { px: Point; yawDeg: number }
}

/** A room is as doubtful as its least certain datum. */
function worst(tones: Tone[]): Tone {
  if (tones.includes('review')) return 'review'
  return tones.every((t) => t === 'confirmed') ? 'confirmed' : 'detected'
}

const WINDOW_LINE_SHARE = 1 / 3 // of the thickness, each side of the axis

function drawWall(wall: Scene['levels'][0]['walls'][0], heightM: number, cal: Cal): WallDraw {
  const [ax, ay] = wall.a
  const length = Math.hypot(wall.b[0] - ax, wall.b[1] - ay)
  const [ux, uy] = length === 0 ? [1, 0] : [(wall.b[0] - ax) / length, (wall.b[1] - ay) / length]
  const [nx, ny] = [-uy, ux]
  const at = (u: number, side: number): Point =>
    mToPx([ax + ux * u + nx * side, ay + uy * u + ny * side], cal)
  const half = wall.thicknessM / 2
  return {
    id: wall.id,
    tone: toneOf(wall.prov),
    axis: [at(0, 0), at(length, 0)],
    pieces: wallSegments(wall, heightM)
      .filter((s) => s.kind === 'solid')
      .map((s) => [at(s.u0, half), at(s.u1, half), at(s.u1, -half), at(s.u0, -half)]),
    openings: wall.openings.map((o) => {
      const [u0, u1] = [o.offsetM - o.widthM / 2, o.offsetM + o.widthM / 2]
      const sides =
        o.type === 'window' ? [1, -1].map((k) => k * wall.thicknessM * WINDOW_LINE_SHARE) : [0]
      return {
        id: o.id,
        type: o.type,
        tone: toneOf(o.prov),
        lines: sides.map((side): [Point, Point] => [at(u0, side), at(u1, side)]),
      }
    }),
  }
}

function labelPoint(polygon: Point[]): Point {
  const c = centroid(polygon)
  if (Number.isFinite(c[0]) && Number.isFinite(c[1])) return c
  const n = polygon.length
  return [polygon.reduce((s, p) => s + p[0], 0) / n, polygon.reduce((s, p) => s + p[1], 0) / n]
}

export function planDraw(scene: Scene, cal: Cal): PlanDraw {
  const level = scene.levels[0]!
  const colorOf = new Map(scene.materials.map((m) => [m.id, m.colorHex]))
  return {
    walls: level.walls.map((w) => drawWall(w, level.heightM, cal)),
    rooms: level.rooms.map((r) => ({
      id: r.id,
      tone: worst([toneOf(r.prov), toneOf(r.labelProv)]),
      name: r.name,
      points: r.polygon.map((p) => mToPx(p, cal)),
      centroid: mToPx(labelPoint(r.polygon), cal),
      areaM2: polygonArea(r.polygon),
      fill: (r.floorMaterialId && colorOf.get(r.floorMaterialId)) || null,
    })),
    pins: scene.photos.flatMap((photo, i) =>
      photo.pose ? [{ number: i + 1, px: mToPx(photo.pose.position, cal) }] : [],
    ),
    start: { px: mToPx(scene.tour.start.position, cal), yawDeg: scene.tour.start.yawDeg },
  }
}
