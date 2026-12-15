import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  attachWalkInput,
  connectLoop,
  createWalkInput,
  takeInput,
  LOOK_RAD_PER_PX,
  type WalkInput,
} from './walk-input'

let surface: HTMLElement
let input: WalkInput
let detach: () => void

beforeEach(() => {
  surface = document.createElement('div')
  input = createWalkInput()
  input.wake = vi.fn()
  detach = attachWalkInput(surface, input)
})
afterEach(() => detach())

const key = (type: 'keydown' | 'keyup', code: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent(type, { code, cancelable: true, ...init })
  surface.dispatchEvent(event)
  return event
}
const pointer = (type: string, clientX: number, pointerId = 1, button = 0) => {
  const event = new MouseEvent(type, { clientX, button, cancelable: true })
  Object.assign(event, { pointerId, pointerType: 'mouse' })
  surface.dispatchEvent(event)
}

describe('keyboard', () => {
  test('tracks the walk keys while held and wakes the loop', () => {
    key('keydown', 'KeyW')
    key('keydown', 'ArrowLeft')
    expect([...input.keys]).toEqual(['KeyW', 'ArrowLeft'])
    expect(input.wake).toHaveBeenCalledTimes(2)
    key('keyup', 'KeyW')
    expect([...input.keys]).toEqual(['ArrowLeft'])
  })

  test('keeps the page from scrolling on handled keys only', () => {
    expect(key('keydown', 'ArrowUp').defaultPrevented).toBe(true)
    expect(key('keydown', 'Tab').defaultPrevented).toBe(false)
    expect(input.keys.has('Tab')).toBe(false)
  })

  test('leaves browser shortcuts alone', () => {
    expect(key('keydown', 'KeyE', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(key('keydown', 'ArrowLeft', { altKey: true }).defaultPrevented).toBe(false)
    expect(input.keys.size).toBe(0)
  })

  test('drops every held key when the surface loses focus', () => {
    key('keydown', 'KeyW')
    surface.dispatchEvent(new Event('blur'))
    expect(input.keys.size).toBe(0)
  })
})

describe('dragging to look', () => {
  test('accumulates the yaw of a drag, to the left when dragging right', () => {
    pointer('pointerdown', 100)
    pointer('pointermove', 140)
    pointer('pointermove', 150)
    expect(input.lookYaw).toBeCloseTo(50 * LOOK_RAD_PER_PX)
    expect(input.wake).toHaveBeenCalledTimes(2)
  })

  test('ignores moves without a drag, after it ended, and from another pointer', () => {
    pointer('pointermove', 50)
    pointer('pointerdown', 100)
    pointer('pointermove', 120, 2)
    pointer('pointerup', 100)
    pointer('pointermove', 200)
    expect(input.lookYaw).toBe(0)
  })

  test('keeps the first pointer when a second one goes down (multi-touch)', () => {
    pointer('pointerdown', 100, 1)
    pointer('pointerdown', 300, 2)
    pointer('pointermove', 110, 2)
    expect(input.lookYaw).toBe(0)
    pointer('pointermove', 120, 1)
    expect(input.lookYaw).toBeCloseTo(20 * LOOK_RAD_PER_PX)
  })

  test('does not open the context menu on the surface', () => {
    const menu = new MouseEvent('contextmenu', { cancelable: true })
    surface.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
  })

  test('ignores the secondary mouse button', () => {
    pointer('pointerdown', 100, 1, 2)
    pointer('pointermove', 150)
    expect(input.lookYaw).toBe(0)
  })
})

describe('cleanup', () => {
  test('removes every listener it added and clears the held keys', () => {
    const add = vi.spyOn(surface, 'addEventListener')
    const remove = vi.spyOn(surface, 'removeEventListener')
    const other = createWalkInput()
    const off = attachWalkInput(surface, other)
    key('keydown', 'KeyS')
    off()
    expect(remove).toHaveBeenCalledTimes(add.mock.calls.length)
    for (const [type, handler] of add.mock.calls) {
      expect(remove).toHaveBeenCalledWith(type, handler)
    }
    expect(other.keys.size).toBe(0)
    key('keydown', 'KeyD')
    expect(other.keys.has('KeyD')).toBe(false)
  })
})

describe('leaving the walk', () => {
  test('forgets the held touch control and the pending drag, so nothing walks on re-entry', () => {
    input.advance = true
    input.lookYaw = 0.4
    detach()
    expect(input.advance).toBe(false)
    expect(input.lookYaw).toBe(0)
  })
})

describe('frame loop side', () => {
  test('takeInput joins keys and touch, and hands over the drag yaw only once', () => {
    input.keys.add('KeyS')
    input.advance = true
    input.lookYaw = 0.3
    expect(takeInput(input)).toEqual({ axes: { forward: 0, strafe: 0, turn: 0 }, look: 0.3 })
    expect(takeInput(input).look).toBe(0)
  })

  test('connectLoop registers the wake function until it is disconnected', () => {
    const wake = vi.fn()
    const disconnect = connectLoop(input, wake)
    input.wake()
    expect(wake).toHaveBeenCalledTimes(1)
    disconnect()
    input.wake()
    expect(wake).toHaveBeenCalledTimes(1)
  })
})
