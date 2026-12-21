import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ApiRequestError } from '../api'
import { SceneConflictError, SceneInvalidError } from '../scene'
import { initEditor, type EditorState } from './editor'
import { createAutosaver, useAutosave, type AutosaveState } from './autosave'
import { emptyScene } from './test-scene'

const api = vi.hoisted(() => ({ saveSceneDraft: vi.fn(), getSceneDraft: vi.fn() }))
vi.mock('../scene', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scene')>()),
  saveSceneDraft: api.saveSceneDraft,
  getSceneDraft: api.getSceneDraft,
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
  api.getSceneDraft.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('useAutosave', () => {
  test('saves nothing for the loaded scene', async () => {
    const { result } = setup()
    await tick(5000)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
    expect(result.current.status).toBe('saved')
  })

  test('saves what the editor opened with when it is not what the server holds (a suggestion)', async () => {
    api.saveSceneDraft.mockReturnValue(ok(5))
    renderHook(() => useAutosave('p1', edit(1), 4, emptyScene))
    await tick(800)
    expect(api.saveSceneDraft).toHaveBeenCalledWith('p1', 4, edit(1).scene, expect.any(AbortSignal))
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

  test('does not save, nor re-render, while a gesture is open; it saves when it ends', async () => {
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    const drag = (n: number): EditorState => ({ ...edit(n), gesture: base.scene })
    const seen = result.current
    rerender({ state: drag(1) })
    rerender({ state: drag(2) })
    await tick(3000)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
    expect(result.current).toBe(seen)
    rerender({ state: edit(2) })
    await tick(800)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
  })

  test('a change while already saving does not announce saving again', async () => {
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    const saving = result.current
    rerender({ state: edit(2) })
    expect(result.current).toBe(saving)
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

  test('unmounting with unsaved changes sends them once, without aborting', async () => {
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { rerender, unmount } = setup()
    rerender({ state: edit(1) })
    unmount()
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    expect(api.saveSceneDraft).toHaveBeenCalledWith('p1', 0, edit(1).scene, expect.anything())
    expect((api.saveSceneDraft.mock.calls[0]![3] as AbortSignal).aborted).toBe(false)
    await tick(10_000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
  })

  test('unmounting with nothing unsaved saves nothing', async () => {
    const { unmount } = setup()
    unmount()
    await tick(5000)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
  })

  test('an edit during the backoff cancels the wait and is saved after the debounce', async () => {
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('offline'))
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    expect(result.current.status).toBe('error')
    rerender({ state: edit(2) })
    await tick(799)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
    expect(api.saveSceneDraft).toHaveBeenLastCalledWith('p1', 0, edit(2).scene, expect.anything())
    expect(result.current.status).toBe('saved')
    await tick(10_000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
  })

  test('unmounting during the backoff tries once more and leaves no timers behind', async () => {
    api.saveSceneDraft.mockRejectedValue(new TypeError('offline'))
    const { rerender, unmount } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    unmount()
    await tick(0)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  test('an edit that arrives during a save that ends in 422 is saved afterwards', async () => {
    let reject!: (e: unknown) => void
    api.saveSceneDraft.mockReturnValueOnce(new Promise((_, r) => (reject = r)))
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    rerender({ state: edit(2) })
    await tick(1000)
    await act(async () => reject(new SceneInvalidError('scene_invalid', [])))
    await tick(800)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
    expect(api.saveSceneDraft).toHaveBeenLastCalledWith('p1', 0, edit(2).scene, expect.anything())
    expect(result.current.status).toBe('saved')
  })

  test('an edit that arrives while the retries run out is saved afterwards', async () => {
    let fail!: (e: unknown) => void
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('1'))
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('2'))
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('3'))
    api.saveSceneDraft.mockReturnValueOnce(new Promise((_, r) => (fail = r)))
    api.saveSceneDraft.mockReturnValue(ok(1))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800 + 1000 + 2000 + 4000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(4)
    rerender({ state: edit(2) })
    await act(async () => fail(new TypeError('4')))
    await tick(800)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(5)
    expect(result.current.status).toBe('saved')
  })

  describe('beforeunload', () => {
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    test('warns while there are unsaved changes, then stops warning', async () => {
      api.saveSceneDraft.mockReturnValue(ok(1))
      const { rerender, unmount } = setup()
      expect(leave()).toBe(false)
      rerender({ state: edit(1) })
      expect(leave()).toBe(true)
      await tick(800)
      expect(leave()).toBe(false)
      rerender({ state: edit(2) })
      expect(leave()).toBe(true)
      unmount()
      expect(leave()).toBe(false)
    })
  })

  describe('a 409 after a lost answer', () => {
    const conflict = () =>
      api.saveSceneDraft.mockRejectedValueOnce(new SceneConflictError('revision_conflict'))

    test('adopts the server revision when the server holds exactly what was sent', async () => {
      conflict()
      api.saveSceneDraft.mockReturnValue(ok(6))
      api.getSceneDraft.mockResolvedValue({
        revision: 5,
        schema_version: '0.1.0',
        scene: JSON.parse(JSON.stringify(edit(1).scene)),
      })
      const { result, rerender } = setup(4)
      rerender({ state: edit(1) })
      await tick(800)
      expect(result.current.status).toBe('saved')
      rerender({ state: edit(2) })
      await tick(800)
      expect(api.saveSceneDraft).toHaveBeenLastCalledWith('p1', 5, edit(2).scene, expect.anything())
    })

    test('stays a conflict when the server holds something else, or nothing', async () => {
      conflict()
      api.getSceneDraft.mockResolvedValue({
        revision: 5,
        schema_version: '0.1.0',
        scene: edit(9).scene,
      })
      const { result, rerender } = setup(4)
      rerender({ state: edit(1) })
      await tick(800)
      expect(result.current).toMatchObject({ status: 'conflict', code: 'revision_conflict' })

      conflict()
      api.getSceneDraft.mockResolvedValue(null)
      const other = setup(4)
      other.rerender({ state: edit(1) })
      await tick(800)
      expect(other.result.current.status).toBe('conflict')

      conflict()
      api.getSceneDraft.mockRejectedValue(new TypeError('offline'))
      const third = setup(4)
      third.rerender({ state: edit(1) })
      await tick(800)
      expect(third.result.current.status).toBe('conflict')
    })

    test('other 409 codes do not look at the server', async () => {
      api.saveSceneDraft.mockRejectedValueOnce(new SceneConflictError('project_not_editable'))
      const { result, rerender } = setup()
      rerender({ state: edit(1) })
      await tick(800)
      expect(result.current).toMatchObject({ status: 'conflict', code: 'project_not_editable' })
      expect(api.getSceneDraft).not.toHaveBeenCalled()
    })
  })

  describe('client errors', () => {
    test('a 400 is not retried', async () => {
      api.saveSceneDraft.mockRejectedValue(new ApiRequestError(400, 'bad_request', 'no'))
      const { result, rerender } = setup()
      rerender({ state: edit(1) })
      await tick(30_000)
      expect(result.current.status).toBe('error')
      expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    })

    test('a 429 and a 500 are retried', async () => {
      api.saveSceneDraft.mockRejectedValueOnce(new ApiRequestError(429, 'slow', 'no'))
      api.saveSceneDraft.mockRejectedValueOnce(new ApiRequestError(500, 'boom', 'no'))
      api.saveSceneDraft.mockReturnValue(ok(1))
      const { result, rerender } = setup()
      rerender({ state: edit(1) })
      await tick(800 + 1000 + 2000)
      expect(result.current.status).toBe('saved')
    })
  })

  test('undoing to the saved scene after a 422 leaves no timer looping', async () => {
    api.saveSceneDraft.mockRejectedValue(new SceneInvalidError('scene_invalid', []))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800)
    expect(result.current.status).toBe('invalid')
    rerender({ state: base })
    await tick(800)
    expect(result.current.status).toBe('saved')
    expect(vi.getTimerCount()).toBe(0)
    await tick(10_000)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
  })

  test('undoing to the saved scene after the retries ran out leaves no timer looping', async () => {
    api.saveSceneDraft.mockRejectedValue(new TypeError('offline'))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await tick(800 + 1000 + 2000 + 4000)
    expect(result.current.status).toBe('error')
    rerender({ state: base })
    await tick(800)
    expect(result.current.status).toBe('saved')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('createAutosaver, as the hook drives it', () => {
  const states: AutosaveState[] = []
  const make = () => {
    states.length = 0
    return createAutosaver('p1', { revision: 0, scene: base.scene }, (s) => states.push(s))
  }

  test('an abort while asking the server does not leave it stuck in conflict', async () => {
    const saver = make()
    saver.start()
    api.saveSceneDraft.mockRejectedValueOnce(new SceneConflictError('revision_conflict'))
    api.saveSceneDraft.mockReturnValue(ok(1))
    api.getSceneDraft.mockImplementation(async () => {
      saver.push(base.scene) // undone to what was saved...
      saver.stop() // ...and the component goes away: nothing pending, so it aborts
      return null
    })
    saver.push(edit(1).scene)
    await tick(800)
    saver.start() // a remount
    saver.push(edit(2).scene)
    await tick(800)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
    expect(states.at(-1)?.status).toBe('saved')
  })

  test('start after a stop with changes still unsaved warns again and saves them', async () => {
    const saver = make()
    saver.start()
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('offline'))
    api.saveSceneDraft.mockReturnValue(ok(1))
    saver.push(edit(1).scene)
    saver.stop() // final attempt, fails quietly
    await tick(0)
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(leave()).toBe(false)
    saver.start()
    expect(leave()).toBe(true)
    await tick(800)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2)
    expect(states.at(-1)?.status).toBe('saved')
    expect(leave()).toBe(false)
    saver.stop()
  })
})
