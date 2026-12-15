import { describe, expect, test } from 'vitest'
import type { Scene } from '../scene/schema'
import { startCamera } from './camera'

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
