import { act, render, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight, usePreflightDispatch } from './context'
import { actions } from './editor'
import { emptyScene } from './test-scene'

const wrapper = ({ children }: { children: ReactNode }) => (
  <PreflightProvider initialScene={emptyScene}>{children}</PreflightProvider>
)

describe('usePreflightDispatch', () => {
  test('is stable and its consumers do not render when the state changes', () => {
    let renders = 0
    const seen: unknown[] = []
    let dispatchFromState!: ReturnType<typeof usePreflight>['dispatch']
    function OnlyDispatch() {
      renders++
      seen.push(usePreflightDispatch())
      return null
    }
    function Reader() {
      dispatchFromState = usePreflight().dispatch
      return null
    }
    render(
      <PreflightProvider initialScene={emptyScene}>
        <OnlyDispatch />
        <Reader />
      </PreflightProvider>,
    )
    act(() => dispatchFromState(actions.addWall([0, 0], [1, 0], 0.2)))
    expect(renders).toBe(1)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(dispatchFromState)
  })

  test('throws outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => usePreflightDispatch())).toThrow(/PreflightProvider/)
    vi.restoreAllMocks()
  })
})

describe('usePreflight', () => {
  test('hands out the same value until the state changes', () => {
    const { result, rerender } = renderHook(() => usePreflight(), { wrapper })
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    act(() => result.current.dispatch({ type: 'select', selection: null }))
    expect(result.current).toBe(first)
    act(() => result.current.dispatch(actions.addWall([0, 0], [1, 0], 0.2)))
    expect(result.current).not.toBe(first)
    expect(result.current.dispatch).toBe(first.dispatch)
  })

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
