// Pure helpers shared by the plan overlay and the editor. Plane frame: x right, y up, metres;
// pixels have y down (see escena canónica §2).
import type { Calibration, Point, Scene } from './schema'

export function pxToM(
  px: Point,
  calibration: Pick<Calibration, 'metersPerPx' | 'originPx'>,
): Point {
  const { metersPerPx, originPx } = calibration
  return [(px[0] - originPx[0]) * metersPerPx, (originPx[1] - px[1]) * metersPerPx]
}

export function mToPx(m: Point, calibration: Pick<Calibration, 'metersPerPx' | 'originPx'>): Point {
  const { metersPerPx, originPx } = calibration
  return [originPx[0] + m[0] / metersPerPx, originPx[1] - m[1] / metersPerPx]
}

/** Rounds to 0.1 deg first so 359.96 becomes 0, not 360. */
export function normalizeYaw(deg: number): number {
  const rounded = Math.round(deg * 10) / 10
  return ((rounded % 360) + 360) % 360
}

/** Shoelace area (m2), absolute value, any winding, implicitly closed. */
export function polygonArea(polygon: readonly Point[]): number {
  let twice = 0
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length] as Point
    twice += p[0] * q[1] - q[0] * p[1]
  })
  return Math.abs(twice) / 2
}

/**
 * Returns a new scene with the in-plane geometry scaled by k (recalibration): wall ends, opening
 * offsets and widths, room polygons, photo poses, tour start and metersPerPx.
 * shortcut: thickness, heights, areaM2 and reference.lengthM are user/default inputs and are kept;
 * revisit if recalibration should rewrite them too.
 */
export function rescale(scene: Scene, k: number): Scene {
  const scalePoint = (p: Point): Point => [p[0] * k, p[1] * k]
  const { plan } = scene
  return {
    ...scene,
    plan:
      plan === null
        ? null
        : {
            ...plan,
            calibration: { ...plan.calibration, metersPerPx: plan.calibration.metersPerPx * k },
          },
    levels: scene.levels.map((level) => ({
      ...level,
      walls: level.walls.map((wall) => ({
        ...wall,
        a: scalePoint(wall.a),
        b: scalePoint(wall.b),
        openings: wall.openings.map((o) => ({
          ...o,
          offsetM: o.offsetM * k,
          widthM: o.widthM * k,
        })),
      })),
      rooms: level.rooms.map((room) => ({ ...room, polygon: room.polygon.map(scalePoint) })),
    })),
    photos: scene.photos.map((photo) =>
      photo.pose
        ? { ...photo, pose: { ...photo.pose, position: scalePoint(photo.pose.position) } }
        : photo,
    ),
    tour: { start: { ...scene.tour.start, position: scalePoint(scene.tour.start.position) } },
  }
}
