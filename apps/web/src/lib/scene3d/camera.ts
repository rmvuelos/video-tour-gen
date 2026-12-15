import type { SceneInput } from './types'

export interface StartCamera {
  position: readonly [number, number, number]
  /** A point one metre ahead, at eye height. */
  target: readonly [number, number, number]
}

/** `tour.start` to 3D: X = x, Y = eye height, Z = -y; yaw is counter-clockwise from +x. */
export function startCamera({
  position,
  yawDeg,
  eyeHeightM,
}: SceneInput['tour']['start']): StartCamera {
  const yaw = (yawDeg * Math.PI) / 180
  const [x, y] = position
  return {
    position: [x, eyeHeightM, -y],
    target: [x + Math.cos(yaw), eyeHeightM, -(y + Math.sin(yaw))],
  }
}
