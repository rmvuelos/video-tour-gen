import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { usePreflightDispatch } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { PreflightEditor } from './PreflightEditor'

function Lock({ locked }: { locked: boolean }) {
  const dispatch = usePreflightDispatch()
  useEffect(() => dispatch({ type: 'setLocked', locked }), [dispatch, locked])
  return null
}

function setup(locked: boolean, idle?: React.ReactNode) {
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  window.matchMedia = vi.fn(() => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  const ui = (on: boolean) => (
    <PreflightProvider initialScene={smallFlat}>
      <Lock locked={on} />
      <PreflightEditor planUrl="/plan.png" widthPx={2400} heightPx={1200} idle={idle} />
    </PreflightProvider>
  )
  const view = render(ui(locked))
  return { lock: (on: boolean) => view.rerender(ui(on)) }
}

describe('PreflightEditor read-only', () => {
  test('disables every tool and keeps Select pressed', () => {
    setup(true)
    const bar = screen.getByRole('toolbar', { name: 'Tools' })
    const buttons = bar.querySelectorAll('button')
    expect(buttons).toHaveLength(7)
    for (const button of buttons) expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('does not take a tool from its key either', async () => {
    setup(true)
    const user = userEvent.setup()
    screen.getByRole('application', { name: 'Floor plan' }).focus()
    await user.keyboard('w')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('leaves the tools on when it is not locked', () => {
    setup(false)
    expect(screen.getByRole('button', { name: 'Wall' })).not.toHaveAttribute('aria-disabled')
  })

  test('keeps the focus on the tool that had it when the editor locks', async () => {
    const { lock } = setup(false)
    screen.getByRole('button', { name: 'Wall' }).focus()
    await act(async () => lock(true))
    expect(screen.getByRole('button', { name: 'Wall' })).toHaveFocus()
  })

  test('a press on a tool of a locked editor does nothing', async () => {
    setup(true)
    await userEvent.click(screen.getByRole('button', { name: 'Wall' }))
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('PreflightEditor idle', () => {
  test('shows its card over the plan and keeps the tools, canvas and inspector out of reach', () => {
    setup(false, <button type="button">Start tracing</button>)
    expect(screen.getByRole('button', { name: 'Start tracing' })).toBeEnabled()
    expect(screen.getByRole('toolbar', { name: 'Tools' }).closest('[inert]')).not.toBeNull()
    expect(
      screen.getByRole('application', { name: 'Floor plan' }).closest('[inert]'),
    ).not.toBeNull()
    expect(screen.getByRole('region', { name: 'Inspector' }).closest('[inert]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Start tracing' }).closest('[inert]')).toBeNull()
  })

  test('leaves nothing inert without a card', () => {
    setup(false)
    expect(document.querySelector('[inert]')).toBeNull()
  })
})
