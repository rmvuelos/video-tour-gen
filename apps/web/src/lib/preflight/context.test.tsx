import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from './context'
import { actions } from './editor'
import { emptyScene } from './test-scene'

const wrapper = ({ children }: { children: ReactNode }) => (
  <PreflightProvider initialScene={emptyScene}>{children}</PreflightProvider>
)

describe('usePreflight', () => {
  test('starts from the scene it is given, with no history', () => {
    const { result } = renderHook(() => usePreflight(), { wrapper })
    expect(result.current.state.scene).toBe(emptyScene)
    expect(result.current.state.past).toEqual([])
  })

  test('dispatch edits and undoes the scene', () => {
    const { result } = renderHook(() => usePreflight(), { wrapper })
    act(() => result.current.dispatch(actions.addWall([0, 0], [1, 0], 0.2)))
    expect(result.current.state.scene.levels[0]!.walls).toHaveLength(1)
    act(() => result.current.dispatch({ type: 'undo' }))
    expect(result.current.state.scene).toBe(emptyScene)
  })

  test('throws outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => usePreflight())).toThrow(/PreflightProvider/)
    vi.restoreAllMocks()
  })
})
