import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_GAP_MS, RESIGN_AFTER_MS, useResign } from './use-resign'

function visibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useResign', () => {
  const refresh = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    refresh.mockReset()
  })
  afterEach(() => {
    visibility('visible')
    vi.useRealTimers()
  })

  it('lists again when the tab comes back after more than ten minutes', () => {
    renderHook(() => useResign(refresh))
    act(() => visibility('hidden'))
    vi.setSystemTime(1_000_000 + RESIGN_AFTER_MS + 1)
    act(() => visibility('visible'))
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('does not repeat the request for a failure right after a visibility refresh', () => {
    const { result } = renderHook(() => useResign(refresh))
    act(() => visibility('hidden'))
    vi.setSystemTime(1_000_000 + RESIGN_AFTER_MS + 1)
    act(() => visibility('visible'))
    vi.setSystemTime(1_000_000 + RESIGN_AFTER_MS + MIN_GAP_MS)
    act(() => result.current())
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('does nothing for a short absence', () => {
    renderHook(() => useResign(refresh))
    act(() => visibility('hidden'))
    vi.setSystemTime(1_000_000 + RESIGN_AFTER_MS - 1000)
    act(() => visibility('visible'))
    expect(refresh).not.toHaveBeenCalled()
  })

  it('lists again once when thumbnails fail, and never in a loop', () => {
    const { result } = renderHook(() => useResign(refresh))
    act(() => {
      result.current()
      result.current()
      result.current()
    })
    expect(refresh).toHaveBeenCalledOnce()
    // The new URLs fail too: nothing happens until the gap has passed.
    vi.setSystemTime(1_000_000 + MIN_GAP_MS - 1)
    act(() => result.current())
    expect(refresh).toHaveBeenCalledOnce()
    vi.setSystemTime(1_000_000 + MIN_GAP_MS)
    act(() => result.current())
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('stops listening when it unmounts', () => {
    const { unmount } = renderHook(() => useResign(refresh))
    unmount()
    act(() => visibility('hidden'))
    vi.setSystemTime(1_000_000 + RESIGN_AFTER_MS + 1)
    act(() => visibility('visible'))
    expect(refresh).not.toHaveBeenCalled()
  })
})
