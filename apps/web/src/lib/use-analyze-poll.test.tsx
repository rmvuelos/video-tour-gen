import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ getLatestAnalyzeJob: vi.fn() }))
vi.mock('./uploads', () => api)

import { ANALYZE_MAX_MS, ANALYZE_POLL_MS, useAnalyzePoll } from './use-analyze-poll'

const job = (over: object = {}) => ({ status: 'running', stale: false, ...over })

beforeEach(() => {
  vi.useFakeTimers()
  api.getLatestAnalyzeJob.mockReset().mockResolvedValue(job())
})
afterEach(() => vi.useRealTimers())

// a stable callback, as the page gives it
const noop = () => {}
const tick = (ms = ANALYZE_POLL_MS) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('useAnalyzePoll', () => {
  it('reads the project every 2 s while analyzing, and is not stuck', async () => {
    const onTick = vi.fn()
    const { result } = renderHook(() => useAnalyzePoll('p1', true, onTick))
    expect(onTick).not.toHaveBeenCalled()
    await tick()
    await tick()
    expect(onTick).toHaveBeenCalledTimes(2)
    expect(result.current).toBe(false)
  })

  it('sets no timer when the project is not analyzing', async () => {
    const onTick = vi.fn()
    renderHook(() => useAnalyzePoll('p1', false, onTick))
    await tick(ANALYZE_MAX_MS)
    expect(onTick).not.toHaveBeenCalled()
    expect(api.getLatestAnalyzeJob).not.toHaveBeenCalled()
  })

  it.each([{ stale: true }, { status: 'failed' }])('is stuck when the job is %o', async (over) => {
    api.getLatestAnalyzeJob.mockResolvedValue(job(over))
    const { result } = renderHook(() => useAnalyzePoll('p1', true, noop))
    await tick()
    expect(result.current).toBe(true)
  })

  it('is stuck at the cap and stops reading', async () => {
    const onTick = vi.fn()
    const { result } = renderHook(() => useAnalyzePoll('p1', true, onTick))
    await tick(ANALYZE_MAX_MS)
    expect(result.current).toBe(true)
    const reads = onTick.mock.calls.length
    expect(reads).toBe(ANALYZE_MAX_MS / ANALYZE_POLL_MS)
    await tick(ANALYZE_MAX_MS)
    expect(onTick).toHaveBeenCalledTimes(reads)
  })

  it('does not call a failed read of the job stuck', async () => {
    api.getLatestAnalyzeJob.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useAnalyzePoll('p1', true, noop))
    await tick()
    expect(result.current).toBe(false)
  })

  it('aborts the read and leaves no timer on unmount', async () => {
    const onTick = vi.fn()
    const { unmount } = renderHook(() => useAnalyzePoll('p1', true, onTick))
    await tick()
    const signal = api.getLatestAnalyzeJob.mock.calls[0]![1] as AbortSignal
    unmount()
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    await tick(ANALYZE_MAX_MS)
    expect(onTick).toHaveBeenCalledTimes(1)
  })

  it('forgets being stuck when the analysis ends', async () => {
    api.getLatestAnalyzeJob.mockResolvedValue(job({ stale: true }))
    const { result, rerender } = renderHook(({ on }) => useAnalyzePoll('p1', on, noop), {
      initialProps: { on: true },
    })
    await tick()
    expect(result.current).toBe(true)
    rerender({ on: false })
    expect(result.current).toBe(false)
  })
})
