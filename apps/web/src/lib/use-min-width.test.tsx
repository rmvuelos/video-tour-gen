import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMinWidth } from './use-min-width'

const listeners = new Set<() => void>()
const list = {
  matches: true,
  media: '',
  addEventListener: vi.fn((_: string, cb: () => void) => listeners.add(cb)),
  removeEventListener: vi.fn((_: string, cb: () => void) => listeners.delete(cb)),
}

function Probe({ token }: { token: string }) {
  return <p>{useMinWidth(token) ? 'wide' : 'narrow'}</p>
}

beforeEach(() => {
  listeners.clear()
  list.matches = true
  window.matchMedia = vi.fn((media: string) => {
    list.media = media
    return list
  }) as unknown as typeof window.matchMedia
})
afterEach(() => {
  document.documentElement.style.removeProperty('--breakpoint-editor')
  // @ts-expect-error jsdom does not define it, so it is removed to leave it that way
  delete window.matchMedia
})

describe('useMinWidth', () => {
  it('reads the token once, not on every render', () => {
    document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
    const read = vi.spyOn(window, 'getComputedStyle')
    const { rerender } = render(<Probe token="--breakpoint-editor" />)
    const first = read.mock.calls.length
    rerender(<Probe token="--breakpoint-editor" />)
    rerender(<Probe token="--breakpoint-editor" />)
    expect(read.mock.calls.length).toBe(first)
    read.mockRestore()
  })

  it('keeps looking when the stylesheet arrives late, and settles on wide', () => {
    vi.useFakeTimers()
    try {
      render(<Probe token="--breakpoint-editor" />)
      expect(screen.getByText('narrow')).toBeInTheDocument()
      document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
      act(() => {
        vi.advanceTimersByTime(500)
      })
      expect(screen.getByText('wide')).toBeInTheDocument()
      expect(window.matchMedia).toHaveBeenCalledWith('(width >= 80rem)')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops looking on unmount', () => {
    vi.useFakeTimers()
    try {
      const { unmount } = render(<Probe token="--breakpoint-editor" />)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks the media query built from the breakpoint token', () => {
    document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
    render(<Probe token="--breakpoint-editor" />)
    expect(window.matchMedia).toHaveBeenCalledWith('(width >= 80rem)')
    expect(screen.getByText('wide')).toBeInTheDocument()
  })

  it('follows the viewport and stops listening on unmount', () => {
    document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
    const { unmount } = render(<Probe token="--breakpoint-editor" />)
    list.matches = false
    act(() => listeners.forEach((cb) => cb()))
    expect(screen.getByText('narrow')).toBeInTheDocument()
    unmount()
    expect(listeners.size).toBe(0)
  })

  it('is narrow while the stylesheet has not defined the token', () => {
    render(<Probe token="--breakpoint-editor" />)
    expect(screen.getByText('narrow')).toBeInTheDocument()
    expect(window.matchMedia).not.toHaveBeenCalled()
  })

  it('is narrow where there is no matchMedia', () => {
    // @ts-expect-error jsdom does not define it, so it is removed to leave it that way
    delete window.matchMedia
    document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
    render(<Probe token="--breakpoint-editor" />)
    expect(screen.getByText('narrow')).toBeInTheDocument()
  })
})
