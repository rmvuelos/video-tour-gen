import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { SceneConflictError, SceneInvalidError } from '../scene'
import { initEditor, type EditorState } from './editor'
import { useAutosave } from './autosave'
import { emptyScene } from './test-scene'

const api = vi.hoisted(() => ({ saveSceneDraft: vi.fn() }))
vi.mock('../scene', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scene')>()),
  saveSceneDraft: api.saveSceneDraft,
}))

const base = initEditor(emptyScene)
const edit = (n: number): EditorState => ({
  ...base,
  scene: { ...emptyScene, tour: { start: { ...emptyScene.tour.start, yawDeg: n } } },
})
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const ok = (revision: number) => Promise.resolve({ revision, warnings: [] })

function setup(revision = 0) {
  return renderHook(({ state }) => useAutosave('p1', state, revision), {
    initialProps: { state: base },
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  api.saveSceneDraft.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('useAutosave', () => {
  test('saves nothing for the loaded scene', async () => {
    const { result } = setup()
    await tick(5000)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
    expect(result.current.status).toBe('saved')
  })

  test('waits 800 ms after the last change and saves the whole scene', async () => {
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    expect(result.current.status).toBe('saving')
    await tick(799)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
    rerender({ state: edit(2) })
    await tick(799)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
    await tick(1)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    expect(api.saveSceneDraft).toHaveBeenCalledWith('p1', 0, edit(2).scene, expect.any(AbortSignal))
    expect(result.current.status).toBe('saved')
  })

  test('uses the revision the server returned for the next save', async () => {
    api.saveSceneDraft.mockReturnValueOnce(ok(7)).mockReturnValueOnce(ok(8))
    const { rerender } = setup(3)
    rerender({ state: edit(1) })
    await tick(800)
    rerender({ state: edit(2) })
    await tick(800)
    expect(api.saveSceneDraft.mock.calls.map((c) => c[1])).toEqual([3, 7])
  })

  test('never saves twice at once: a change during a save is queued, only the last one', async () => {
    let finish!: (v: { revision: number; warnings: [] }) => void
    api.saveSceneDraft.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    api.saveSceneDraft.mockReturnValue(ok(2))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    rerender({ state: edit(2) })
    rerender({ state: edit(3) })
    await tick(2000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    await act(async () => finish({ revision: 1, warnings: [] }))
    await tick(0)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
    expect(api.saveSceneDraft).toHaveBeenLastCalledWith('p1', 1, edit(3).scene, expect.anything())
    expect(result.current.status).toBe('saved')
  })

  test('a 409 stops saving for good and keeps the code', async () => {
    api.saveSceneDraft.mockRejectedValue(new SceneConflictError('revision_conflict'))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    expect(result.current).toMatchObject({ status: 'conflict', code: 'revision_conflict' })
    rerender({ state: edit(2) })
    await tick(10_000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('conflict')
  })

  test('a 422 reports the issues and the next edit tries again', async () => {
    const issues = [{ code: 'opening_out_of_wall', message: 'no', path: '/levels/0/walls/0' }]
    api.saveSceneDraft.mockRejectedValueOnce(new SceneInvalidError('scene_invalid', issues))
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    expect(result.current).toMatchObject({ status: 'invalid', issues })
    await tick(10_000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    rerender({ state: edit(2) })
    await tick(800)
    expect(result.current).toMatchObject({ status: 'saved', issues: [] })
  })

  test('a network error retries with growing waits, then waits for the next edit', async () => {
    api.saveSceneDraft.mockRejectedValue(new TypeError('offline'))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    expect(result.current.status).toBe('error')
    await tick(1000)
    await tick(2000)
    await tick(4000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(4)
    await tick(60_000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(4)
    api.saveSceneDraft.mockReturnValue(ok(1))
    rerender({ state: edit(2) })
    await tick(800)
    expect(result.current.status).toBe('saved')
  })

  test('recovers when a retry works', async () => {
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('offline'))
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    await tick(1000)
    expect(result.current.status).toBe('saved')
  })

  test('unmounting aborts the save in flight and stops everything', async () => {
    api.saveSceneDraft.mockReturnValue(new Promise(() => {}))
    const { rerender, unmount } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    const signal = api.saveSceneDraft.mock.calls[0]![3] as AbortSignal
    unmount()
    expect(signal.aborted).toBe(true)
  })

  test('unmounting before the debounce fires saves nothing', async () => {
    const { rerender, unmount } = setup()
    rerender({ state: edit(1) })
    unmount()
    await tick(5000)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
  })
})
