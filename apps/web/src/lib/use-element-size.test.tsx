import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { useElementSize } from './use-element-size'

function Probe() {
  const [ref, size] = useElementSize<HTMLDivElement>({ width: 10, height: 20 })
  return (
    <div ref={ref} data-testid="box">
      {size.width}x{size.height}
    </div>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('useElementSize', () => {
  test('measures the box before the first paint, without waiting for the observer', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
      height: 200,
    } as DOMRect)
    render(<Probe />)
    expect(screen.getByTestId('box')).toHaveTextContent('300x200')
    vi.restoreAllMocks()
  })

  test('keeps the fallback where there is no ResizeObserver', () => {
    render(<Probe />)
    expect(screen.getByTestId('box')).toHaveTextContent('10x20')
  })

  test('follows the observed box and stops observing on unmount', () => {
    let notify: (entries: unknown[]) => void = () => {}
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: unknown[]) => void) {
          notify = callback
        }
        observe() {}
        disconnect = disconnect
      },
    )
    const { unmount } = render(<Probe />)
    act(() => notify([{ contentRect: { width: 640, height: 480 } }]))
    expect(screen.getByTestId('box')).toHaveTextContent('640x480')
    act(() => notify([{ contentRect: { width: 640, height: 480 } }])) // same size: nothing to do
    unmount()
    expect(disconnect).toHaveBeenCalled()
  })

  test('ignores a collapsed box (display none)', () => {
    let notify: (entries: unknown[]) => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: unknown[]) => void) {
          notify = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    render(<Probe />)
    act(() => notify([{ contentRect: { width: 0, height: 0 } }]))
    expect(screen.getByTestId('box')).toHaveTextContent('10x20')
  })
})
