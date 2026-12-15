import { render } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'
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
vi.mock('@react-three/fiber', () => ({
  useThree: (select: (s: unknown) => unknown) =>
    select({ camera: {}, gl: { domElement: {} }, invalidate }),
}))

beforeEach(() => {
  created.length = 0
  invalidate.mockClear()
})

describe('Orbit', () => {
  test('aims at the target and limits the distance and the polar angle', () => {
    render(<Orbit target={[1, 1.6, -2]} />)
    const [controls] = created
    expect(controls!.target.set).toHaveBeenCalledWith(1, 1.6, -2)
    expect(controls!.minDistance!).toBeGreaterThan(0)
    expect(controls!.maxDistance!).toBeLessThan(100)
    expect(controls!.maxPolarAngle!).toBeCloseTo(Math.PI / 2)
  })

  test('redraws on change and removes the listener and disposes on unmount', () => {
    const { unmount } = render(<Orbit target={[0, 0, 0]} />)
    const [controls] = created
    const [, onChange] = controls!.addEventListener.mock.calls[0]!
    onChange()
    expect(invalidate).toHaveBeenCalledTimes(1)
    unmount()
    expect(controls!.removeEventListener).toHaveBeenCalledWith('change', onChange)
    expect(controls!.dispose).toHaveBeenCalledTimes(1)
  })
})
