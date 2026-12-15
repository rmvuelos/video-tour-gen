import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { HoldToWalk } from './HoldToWalk'

const setup = () => {
  const onHold = vi.fn()
  render(<HoldToWalk onHold={onHold} />)
  return { onHold, button: screen.getByRole('button', { name: /hold to walk forward/i }) }
}

describe('HoldToWalk', () => {
  test('is held from pointer down until pointer up', () => {
    const { onHold, button } = setup()
    fireEvent.pointerDown(button)
    expect(onHold).toHaveBeenLastCalledWith(true)
    fireEvent.pointerUp(button)
    expect(onHold).toHaveBeenLastCalledWith(false)
  })

  test('is released when the pointer is cancelled or the button loses focus', () => {
    const { onHold, button } = setup()
    fireEvent.pointerDown(button)
    fireEvent.pointerCancel(button)
    expect(onHold).toHaveBeenLastCalledWith(false)
    fireEvent.pointerDown(button)
    fireEvent.blur(button)
    expect(onHold).toHaveBeenLastCalledWith(false)
  })

  test.each([' ', 'Enter'])('can be held with the %j key', (key) => {
    const { onHold, button } = setup()
    fireEvent.keyDown(button, { key })
    expect(onHold).toHaveBeenLastCalledWith(true)
    fireEvent.keyUp(button, { key })
    expect(onHold).toHaveBeenLastCalledWith(false)
  })

  test('releases on unmount (the control disappears while held), but not on re-render', () => {
    const onHold = vi.fn()
    const { rerender, unmount } = render(<HoldToWalk onHold={onHold} />)
    rerender(<HoldToWalk onHold={onHold} />)
    expect(onHold).not.toHaveBeenCalled()
    unmount()
    expect(onHold).toHaveBeenCalledExactlyOnceWith(false)
  })

  test('ignores other keys', () => {
    const { onHold, button } = setup()
    fireEvent.keyDown(button, { key: 'a' })
    expect(onHold).not.toHaveBeenCalled()
  })
})
