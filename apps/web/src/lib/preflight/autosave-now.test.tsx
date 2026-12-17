import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { SceneConflictError, SceneInvalidError } from '../scene'
import { initEditor, type EditorState } from './editor'
import { useAutosave } from './autosave'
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
const ok = (revision: number) => Promise.resolve({ revision, warnings: [] })
const setup = (revision = 3) =>
  renderHook(({ state }) => useAutosave('p1', state, revision), { initialProps: { state: base } })

beforeEach(() => {
  vi.useFakeTimers()
  api.saveSceneDraft.mockReset()
  api.getSceneDraft.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('saveNow', () => {
  test('answers the revision at once when nothing is unsaved', async () => {
    const { result } = setup()
    await expect(result.current.saveNow()).resolves.toBe(3)
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
  })

  test('sends the pending change without waiting for the debounce and answers the new revision', async () => {
    api.saveSceneDraft.mockReturnValue(ok(4))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    let revision: number | null = null
    await act(async () => {
      revision = await result.current.saveNow()
    })
    expect(revision).toBe(4)
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    expect(api.saveSceneDraft).toHaveBeenCalledWith('p1', 3, edit(1).scene, expect.any(AbortSignal))
    await act(() => vi.advanceTimersByTimeAsync(2000)) // the debounce it cut short sends nothing more
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('saved')
  })

  test('waits for the save in flight, and for the change that came behind it', async () => {
    let finish!: (answer: unknown) => void
    api.saveSceneDraft.mockReturnValueOnce(new Promise((r) => (finish = r)))
    api.saveSceneDraft.mockReturnValue(ok(5))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await act(() => vi.advanceTimersByTimeAsync(800)) // the first save is now in flight
    rerender({ state: edit(2) })
    const asked = result.current.saveNow()
    await act(async () => finish({ revision: 4, warnings: [] }))
    await expect(asked).resolves.toBe(5)
    expect(api.saveSceneDraft).toHaveBeenLastCalledWith(
      'p1',
      4,
      edit(2).scene,
      expect.any(AbortSignal),
    )
  })

  test('answers null when the server refuses the draft, and says why', async () => {
    api.saveSceneDraft.mockRejectedValue(
      new SceneInvalidError('scene_invalid', [{ code: 'x', message: '', path: null }]),
    )
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    let revision: number | null = 0
    await act(async () => {
      revision = await result.current.saveNow()
    })
    expect(revision).toBeNull()
    expect(result.current.status).toBe('invalid')
  })

  test('answers null after a conflict with something unsaved, and the revision with nothing', async () => {
    api.saveSceneDraft.mockRejectedValue(new SceneConflictError('project_not_editable'))
    const { result, rerender } = setup()
    await expect(result.current.saveNow()).resolves.toBe(3)
    rerender({ state: edit(1) })
    let revision: number | null = 0
    await act(async () => {
      revision = await result.current.saveNow()
    })
    expect(revision).toBeNull()
    await expect(result.current.saveNow()).resolves.toBeNull()
  })

  test('answers null at once when the network fails, without the waits of the retries', async () => {
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('offline'))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    let revision: number | null = 0
    await act(async () => {
      revision = await result.current.saveNow()
    })
    expect(revision).toBeNull()
    expect(api.saveSceneDraft).toHaveBeenCalledTimes(2) // once, and once more it is asked again
    expect(result.current.status).toBe('error')
  })

  test('cuts a retry wait short and tries once more', async () => {
    api.saveSceneDraft.mockRejectedValueOnce(new TypeError('offline'))
    api.saveSceneDraft.mockReturnValue(ok(4))
    const { result, rerender } = setup()
    rerender({ state: edit(1) })
    await act(() => vi.advanceTimersByTimeAsync(800)) // failed, now waiting to retry
    let revision: number | null = 0
    await act(async () => {
      revision = await result.current.saveNow()
    })
    expect(revision).toBe(4)
  })
})
