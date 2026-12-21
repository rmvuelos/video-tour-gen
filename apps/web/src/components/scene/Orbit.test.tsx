import { render } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'
import { MAX_DISTANCE_M, MIN_DISTANCE_M } from '../../lib/scene3d/camera'
import { Orbit } from './Orbit'

type FakeControls = {
  target: { set: Mock }
  update: Mock
  dispose: Mock
  addEventListener: Mock
  removeEventListener: Mock
  minDistance?: number
  maxDistance?: number
  maxPolarAngle?: number
}

const created = vi.hoisted(() => [] as FakeControls[])

vi.mock('three/examples/jsm/controls/OrbitControls.js', () => ({
  OrbitControls: class {
    target = { set: vi.fn() }
    update = vi.fn()
    dispose = vi.fn()
    addEventListener = vi.fn()
    removeEventListener = vi.fn()
    constructor() {
      created.push(this)
    }
  },
}))

const invalidate = vi.fn()
const camera = { position: { set: vi.fn() } }
vi.mock('@react-three/fiber', () => ({
  useThree: (select: (s: unknown) => unknown) =>
    select({ camera, gl: { domElement: {} }, invalidate }),
}))

const view = { position: [1, 8, 4], target: [1, 0, -2] } as const

beforeEach(() => {
  created.length = 0
  invalidate.mockClear()
  camera.position.set.mockClear()
})

describe('Orbit', () => {
  test('puts the camera on the overview, aims at its target and limits distance and angle', () => {
    render(<Orbit view={view} />)
    const [controls] = created
    expect(camera.position.set).toHaveBeenCalledWith(1, 8, 4)
    expect(controls!.target.set).toHaveBeenCalledWith(1, 0, -2)
    expect(controls!.minDistance).toBe(MIN_DISTANCE_M)
    expect(controls!.maxDistance).toBe(MAX_DISTANCE_M)
    expect(controls!.maxPolarAngle!).toBeCloseTo(Math.PI / 2)
  })

  test('redraws on change and removes the listener and disposes on unmount', () => {
    const { unmount } = render(<Orbit view={view} />)
    const [controls] = created
    const [, onChange] = controls!.addEventListener.mock.calls[0]!
    onChange()
    expect(invalidate).toHaveBeenCalledTimes(1)
    unmount()
    expect(controls!.removeEventListener).toHaveBeenCalledWith('change', onChange)
    expect(controls!.dispose).toHaveBeenCalledTimes(1)
  })
})
