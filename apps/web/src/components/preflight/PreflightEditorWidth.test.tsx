import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { PreflightEditor } from './PreflightEditor'

// A ResizeObserver that reports the width the test gives it, for whatever element is observed.
let width = 0
let callbacks: ResizeObserverCallback[] = []
beforeEach(() => {
  callbacks = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe(target: Element) {
        callbacks.forEach((cb) =>
          cb([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as never),
        )
      }
      disconnect() {}
      unobserve() {}
    },
  )
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  window.matchMedia = vi.fn(() => ({
    matches: true, // a wide viewport: only the room of the editor itself decides
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})
afterEach(() => vi.unstubAllGlobals())

function setup(editorWidth: number) {
  width = editorWidth
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PreflightEditor planUrl="/plan.png" widthPx={2400} heightPx={1200} />
    </PreflightProvider>,
  )
}
const details = () => screen.queryByRole('button', { name: 'Details' })

describe('PreflightEditor, by the room it has', () => {
  test('keeps the inspector beside the plan when the editor is wide enough', () => {
    setup(1400)
    expect(details()).toBeNull()
    expect(screen.getByRole('heading', { name: 'Scene' })).toBeInTheDocument()
  })

  test('gives the whole width to the plan, and the inspector a Details button, when it is not', () => {
    setup(880) // a 1280 px screen with the sidebar of the app
    expect(details()).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Scene' })).toBeNull()
  })

  test('follows the editor when it grows or shrinks', () => {
    setup(880)
    expect(details()).toBeInTheDocument()
    width = 1400
    act(() =>
      callbacks.forEach((cb) =>
        cb(
          [{ target: document.body, contentRect: { width } } as unknown as ResizeObserverEntry],
          {} as never,
        ),
      ),
    )
    expect(details()).toBeNull()
  })
})
