import { render } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import type { Scene } from '../../lib/scene/schema'
import { buildColliders, WALK_SPEED_MPS } from '../../lib/scene3d/walk'
import { Walk } from './Walk'
import { createWalkInput, type WalkInput } from './walk-input'

const camera = vi.hoisted(() => ({ position: { set: vi.fn() }, lookAt: vi.fn() }))
const invalidate = vi.hoisted(() => vi.fn())
const frames = vi.hoisted(() => ({ run: (dt: number): void => void dt }))

vi.mock('@react-three/fiber', () => ({
  useThree: (select: (s: unknown) => unknown) => select({ camera, invalidate }),
  useFrame: (cb: (state: unknown, dt: number) => void) => {
    frames.run = (dt) => cb({}, dt)
  },
}))

const scene = fixture as unknown as Scene
let input: WalkInput

const onRoom = vi.fn()
const mount = (at: Scene = scene) =>
  render(<Walk scene={at} blockers={buildColliders(at)} input={input} onRoom={onRoom} />)
const lastPosition = () => camera.position.set.mock.calls.at(-1)!

beforeEach(() => {
  vi.clearAllMocks()
  input = createWalkInput()
})

describe('Walk', () => {
  test('puts the camera at tour.start, looking along its yaw', () => {
    mount()
    expect(lastPosition()).toEqual([2.5, 1.6, -2])
    const [x, y, z] = camera.lookAt.mock.calls.at(-1)!
    expect([x, y, z]).toEqual([3.5, 1.6, -2])
  })

  test('lets the input ask for frames while mounted and stops on unmount', () => {
    const { unmount } = mount()
    input.wake()
    expect(invalidate).toHaveBeenCalled()
    unmount()
    invalidate.mockClear()
    input.wake()
    expect(invalidate).not.toHaveBeenCalled()
  })

  test('does nothing, and asks for no more frames, when there is no input', () => {
    mount()
    camera.position.set.mockClear()
    invalidate.mockClear()
    frames.run(0.016)
    expect(camera.position.set).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
  })

  test('moves forward while a key is held and keeps requesting frames', () => {
    mount()
    input.keys.add('KeyW')
    invalidate.mockClear()
    frames.run(3) // the first frame after idling: the delta is idle time, not a frame
    expect(lastPosition()[0]).toBeCloseTo(2.5 + WALK_SPEED_MPS / 60)
    frames.run(0.05)
    expect(lastPosition()[0]).toBeCloseTo(2.5 + WALK_SPEED_MPS * (1 / 60 + 0.05))
    expect(invalidate).toHaveBeenCalled()
  })

  test('walks forward while the touch control is held', () => {
    mount()
    input.advance = true
    frames.run(0.05)
    expect(lastPosition()[0]).toBeGreaterThan(2.5)
  })

  test('applies a drag once and then goes idle', () => {
    mount()
    input.lookYaw = Math.PI / 2
    invalidate.mockClear()
    frames.run(0.016)
    expect(input.lookYaw).toBe(0)
    const [x, , z] = camera.lookAt.mock.calls.at(-1)!
    expect(x).toBeCloseTo(2.5)
    expect(z).toBeCloseTo(-3) // now looking along +y of the plan
    expect(invalidate).not.toHaveBeenCalled()
  })

  test('does not walk through a wall', () => {
    mount()
    input.keys.add('KeyW') // from (2.5, 2) along +x: the east wall is at x = 8
    for (let i = 0; i < 600; i++) frames.run(0.016)
    expect(lastPosition()[0]).toBeLessThan(8)
  })

  test('puts the camera back at the start when it unmounts', () => {
    const { unmount } = mount()
    input.keys.add('KeyW')
    frames.run(0.05)
    unmount()
    expect(lastPosition()).toEqual([2.5, 1.6, -2])
  })
})

describe('Walk room announcements', () => {
  test('reports the start room, then each room entered, but not every frame', () => {
    // Just west of the door (y 2.4 to 3.2) of the wall that splits the living room from the bedroom.
    const door = {
      ...scene,
      tour: { start: { ...scene.tour.start, position: [4.5, 2.8] as [number, number] } },
    }
    mount(door)
    expect(onRoom).toHaveBeenCalledExactlyOnceWith('Salón-cocina')
    input.keys.add('KeyW')
    for (let i = 0; i < 100; i++) frames.run(0.016)
    expect(onRoom.mock.calls.map(([name]) => name)).toEqual(['Salón-cocina', 'Dormitorio'])
  })
})
