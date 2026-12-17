import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'

const api = vi.hoisted(() => ({ approveScene: vi.fn() }))
vi.mock('../../lib/scene', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/scene')>()),
  approveScene: api.approveScene,
}))

import { SceneConflictError } from '../../lib/scene'
import { useApproval } from './use-approval'

const edited = (): Scene => ({ ...cleanFlat, levels: [{ ...cleanFlat.levels[0]!, heightM: 2.9 }] })

function setup(scene: Scene = cleanFlat) {
  const saveNow = vi.fn<() => Promise<number | null>>().mockResolvedValue(5)
  const say = vi.fn()
  const onStale = vi.fn()
  const onApproved = vi.fn()
  const hook = renderHook(
    ({ scene }) =>
      useApproval({
        projectId: 'p1',
        scene,
        initial: { version: null, approved: false },
        saveNow,
        say,
        onStale,
        onApproved,
      }),
    { initialProps: { scene } },
  )
  return { ...hook, saveNow, say, onStale, onApproved }
}

beforeEach(() => {
  api.approveScene.mockReset()
})

describe('useApproval', () => {
  it('approves the scene that was saved, and says so', async () => {
    api.approveScene.mockResolvedValue({ version: 2, approved_at: '', warnings: [] })
    const { result, say, onApproved } = setup()
    await act(() => result.current.approve())
    expect(api.approveScene).toHaveBeenCalledWith('p1', 5)
    expect(result.current).toMatchObject({ mode: 'approved', unchanged: true })
    expect(result.current.version).toEqual({ number: 2, scene: cleanFlat })
    expect(say).toHaveBeenCalledWith('Approved as version 2.')
    expect(onApproved).toHaveBeenCalledOnce()
  })

  it('does not call the plan unchanged when it changed while it was being approved', async () => {
    let finish!: (answer: unknown) => void
    api.approveScene.mockReturnValue(new Promise((r) => (finish = r)))
    const { result, rerender, onApproved } = setup()
    let done!: Promise<void>
    await act(async () => {
      done = result.current.approve()
    })
    const later = edited()
    rerender({ scene: later }) // an edit between saving and the answer
    await act(async () => {
      finish({ version: 1, approved_at: '', warnings: [] })
      await done
    })
    expect(result.current.version).toEqual({ number: 1, scene: cleanFlat }) // what was saved
    expect(result.current.unchanged).toBe(false)
    expect(result.current.mode).toBe('editing') // the new edits are not the approved plan
    expect(onApproved).not.toHaveBeenCalled()
  })

  it('ignores a second press while one approval is on its way', async () => {
    let finish!: (answer: unknown) => void
    api.approveScene.mockReturnValue(new Promise((r) => (finish = r)))
    const { result, saveNow } = setup()
    let first!: Promise<void>
    await act(async () => {
      first = result.current.approve()
      void result.current.approve() // before the state of the first one has rendered
    })
    await act(async () => {
      finish({ version: 1, approved_at: '', warnings: [] })
      await first
    })
    expect(saveNow).toHaveBeenCalledOnce()
    expect(api.approveScene).toHaveBeenCalledOnce()
  })

  it('asks the page to read the project again when it was approved already', async () => {
    api.approveScene.mockRejectedValue(new SceneConflictError('already_approved'))
    const { result, onStale } = setup()
    await act(() => result.current.approve())
    expect(onStale).toHaveBeenCalledOnce()
    expect(result.current.remote).toBeNull()
    expect(result.current.mode).toBe('editing')
  })
})
