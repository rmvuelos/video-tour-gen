import { describe, expect, test } from 'vitest'
import type { Scene } from '../scene/schema'
import {
  CAMERA_FOV_DEG,
  MAX_DISTANCE_M,
  MIN_DISTANCE_M,
  ORBIT_ELEVATION_DEG,
  overviewCamera,
  startCamera,
  type StartCamera,
} from './camera'

const start = (yawDeg: number): Scene['tour']['start'] => ({
  position: [2.5, 2],
  yawDeg,
  eyeHeightM: 1.6,
  prov: { source: 'default' },
})

describe('startCamera', () => {
  test('puts the eye at (x, eyeHeight, -y)', () => {
    expect(startCamera(start(0)).position).toEqual([2.5, 1.6, -2])
  })

  test('yaw 0 looks along +x and yaw 90 looks along +y of the plan (-z in 3D)', () => {
    const east = startCamera(start(0)).target
    expect(east[0]).toBeCloseTo(3.5)
    expect(east[2]).toBeCloseTo(-2)
    const north = startCamera(start(90)).target
    expect(north[0]).toBeCloseTo(2.5)
    expect(north[2]).toBeCloseTo(-3)
    expect(north[1]).toBe(1.6)
  })
})

describe('overviewCamera', () => {
  const levelOf = (corners: [number, number][], heightM = 2.5) =>
    ({
      heightM,
      walls: corners.map((a, i) => ({ a, b: corners[(i + 1) % corners.length]! })),
      rooms: [],
    }) as never
  const sceneOf = (corners: [number, number][], heightM?: number) =>
    ({ levels: [levelOf(corners, heightM)] }) as unknown as Scene
  const square = (side: number): [number, number][] => [
    [0, 0],
    [side, 0],
    [side, side],
    [0, side],
  ]

  test('aims at the middle of the floor plan, at floor level (plan y is -z)', () => {
    const { target } = overviewCamera(
      sceneOf([
        [2, 1],
        [10, 1],
        [10, 5],
        [2, 5],
      ]),
    )
    expect(target).toEqual([6, 0, -3])
  })

  test('looks down at about 50 degrees, from the south of the plan', () => {
    const { position, target } = overviewCamera(sceneOf(square(8)))
    const [dx, dy, dz] = [position[0] - target[0], position[1] - target[1], position[2] - target[2]]
    expect(dx).toBeCloseTo(0)
    expect(dz).toBeGreaterThan(0)
    expect((Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI).toBeCloseTo(ORBIT_ELEVATION_DEG)
  })

  test('is far enough to frame the whole bounding box, and farther for a bigger plan', () => {
    const near = overviewCamera(sceneOf(square(6)))
    const far = overviewCamera(sceneOf(square(12)))
    const distance = (c: StartCamera) => Math.hypot(...c.position.map((v, i) => v - c.target[i]!))
    const half = Math.hypot(6, 6, 2.5) / 2
    expect(distance(near)).toBeGreaterThanOrEqual(
      half / Math.sin((CAMERA_FOV_DEG / 2) * (Math.PI / 180)),
    )
    expect(distance(far)).toBeGreaterThan(distance(near))
  })

  test('stays between the minimum and the maximum orbit distance', () => {
    const distance = (c: StartCamera) => Math.hypot(...c.position.map((v, i) => v - c.target[i]!))
    expect(distance(overviewCamera(sceneOf(square(0.01), 0.01)))).toBeCloseTo(MIN_DISTANCE_M)
    expect(distance(overviewCamera(sceneOf(square(500))))).toBeCloseTo(MAX_DISTANCE_M)
  })

  test('uses the rooms too when a level has no walls, and an empty scene aims at the origin', () => {
    const rooms = [
      {
        polygon: [
          [0, 0],
          [4, 0],
          [4, 4],
        ],
      },
    ]
    const scene = { levels: [{ heightM: 2.5, walls: [], rooms }] } as unknown as Scene
    expect(overviewCamera(scene).target).toEqual([2, 0, -2])
    expect(overviewCamera({ levels: [] } as unknown as Scene).target).toEqual([0, 0, -0])
  })
})
