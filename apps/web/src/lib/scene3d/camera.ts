import type { Scene } from '../scene/schema'

export interface StartCamera {
  position: readonly [number, number, number]
  /** A point one metre ahead, at eye height. */
  target: readonly [number, number, number]
}

/** A plan position and yaw (radians, counter-clockwise from +x) to 3D: X = x, Y = eye height, Z = -y. */
export function cameraAt(x: number, y: number, yawRad: number, eyeHeightM: number): StartCamera {
  return {
    position: [x, eyeHeightM, -y],
    target: [x + Math.cos(yawRad), eyeHeightM, -(y + Math.sin(yawRad))],
  }
}

export function startCamera({
  position: [x, y],
  yawDeg,
  eyeHeightM,
}: Scene['tour']['start']): StartCamera {
  return cameraAt(x, y, (yawDeg * Math.PI) / 180, eyeHeightM)
}

export const CAMERA_FOV_DEG = 60
/** The orbit controls never go closer or farther than this from their target. */
export const MIN_DISTANCE_M = 0.5
export const MAX_DISTANCE_M = 30
/** How steeply the overview looks down: enough to read the shape of the rooms. */
export const ORBIT_ELEVATION_DEG = 50
const MARGIN = 1.1

/**
 * The Orbit view at the start: aimed at the middle of the floor plan, from the south and above,
 * far enough to fit the bounding box of the plan in view (a sphere around it, the vertical field
 * of view being the narrow one), within what the controls allow. shortcut: a plan too big for
 * MAX_DISTANCE_M is cut at the edges, the person can still pan and zoom out no further.
 */
export function overviewCamera(scene: Scene): StartCamera {
  const points = scene.levels.flatMap((l) => [
    ...l.walls.flatMap((w) => [w.a, w.b]),
    ...l.rooms.flatMap((r) => r.polygon),
  ])
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const [minX, maxX] = points.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0]
  const [minY, maxY] = points.length ? [Math.min(...ys), Math.max(...ys)] : [0, 0]
  const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2]
  const heightM = Math.max(0, ...scene.levels.map((l) => l.heightM))
  const radius = Math.hypot(maxX - minX, maxY - minY, heightM) / 2
  const fit = (radius / Math.sin((CAMERA_FOV_DEG / 2) * (Math.PI / 180))) * MARGIN
  const distance = Math.min(MAX_DISTANCE_M, Math.max(MIN_DISTANCE_M, fit))
  const elevation = (ORBIT_ELEVATION_DEG * Math.PI) / 180
  return {
    position: [cx, Math.sin(elevation) * distance, -cy + Math.cos(elevation) * distance],
    target: [cx, 0, -cy],
  }
}
