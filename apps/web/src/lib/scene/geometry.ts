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
  if (!Number.isFinite(deg)) throw new RangeError(`yaw must be finite, got ${deg}`)
  const rounded = Math.round(deg * 10) / 10
  // Re-round: adding 360 leaves float noise (12.3 -> 12.300000000000011).
  return Math.round((((rounded % 360) + 360) % 360) * 10) / 10
}

/** Shoelace area (m2), absolute value, any winding, implicitly closed. */
export function polygonArea(polygon: readonly Point[]): number {
  let twice = 0
  for (let i = 0; i < polygon.length; i++) {
    const [px, py] = polygon[i] as Point
    const [qx, qy] = polygon[(i + 1) % polygon.length] as Point
    twice += px * qy - qx * py
  }
  return Math.abs(twice) / 2
}

/**
 * Returns a new scene with the in-plane geometry scaled by k (recalibration): wall ends, opening
 * offsets and widths, room polygons, photo poses, tour start and metersPerPx.
 * The result is not revalidated (k can push coordinates past the +-1000 limit): callers must run
 * `Scene.safeParse` on it. Throws RangeError unless k is finite and > 0.
 * shortcut: thickness, heights, areaM2 and reference.lengthM are user/default inputs and are kept;
 * revisit if recalibration should rewrite them too.
 */
export function rescale(scene: Scene, k: number): Scene {
  if (!Number.isFinite(k) || k <= 0) throw new RangeError(`k must be finite and > 0, got ${k}`)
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
