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
