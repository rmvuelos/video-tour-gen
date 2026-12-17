import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { PreflightEditor } from './PreflightEditor'

/** The screen is `width` px wide: the editor reads two breakpoints, 80rem and 48rem. */
function setup(width: number) {
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  const lists: { from: number; matches: boolean; listeners: Set<() => void> }[] = []
  window.matchMedia = vi.fn((query: string) => {
    const from = query.includes('80rem') ? 1280 : 768
    const list = {
      from,
      matches: width >= from,
      listeners: new Set<() => void>(),
      addEventListener: (_: string, fn: () => void) => list.listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => list.listeners.delete(fn),
    }
    lists.push(list)
    return list
  }) as unknown as typeof window.matchMedia
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PreflightEditor planUrl="/plan.png" widthPx={2400} heightPx={1200} />
    </PreflightProvider>,
  )
  return {
    resize: (to: number) =>
      act(() =>
        lists.forEach((l) => {
          l.matches = to >= l.from
          l.listeners.forEach((fn) => fn())
        }),
      ),
  }
}
const tools = () =>
  within(screen.getByRole('toolbar', { name: 'Tools' }))
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'))
const NOTICE = 'Trace walls on a larger screen'

describe('PreflightEditor on a phone', () => {
  test('leaves out the tools that trace, and says so', () => {
    setup(390)
    expect(tools()).toEqual(['Select', 'Tour start'])
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
  })

  test('does not take a tracing tool from its key, and says why', async () => {
    setup(390)
    const user = userEvent.setup()
    screen.getByRole('application', { name: 'Floor plan' }).focus()
    await user.keyboard('w')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getAllByRole('status').some((s) => /Wall needs a larger screen/.test(s.textContent!)),
    ).toBe(true)
  })

  test('still picks the tour start', async () => {
    setup(390)
    await userEvent.click(screen.getByRole('button', { name: 'Tour start' }))
    expect(screen.getByRole('button', { name: 'Tour start' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('keeps what is not tracing: Details to review, assign and calibrate', async () => {
    setup(390)
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    const details = screen.getByRole('dialog', { name: 'Details' })
    expect(
      within(details).getByRole('button', { name: /Scale|Set the scale/i }),
    ).toBeInTheDocument()
  })

  test('sizes the plan to its shape', () => {
    setup(390)
    const canvas = screen.getByRole('application', { name: 'Floor plan' })
    expect(canvas.style.getPropertyValue('--plan-aspect')).toBe('2400 / 1200')
  })
})

describe('PreflightEditor from a tablet up', () => {
  test.each([768, 1280])('has every tool and no notice at %i px', (width) => {
    setup(width)
    expect(tools()).toHaveLength(7)
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  test('a tracing tool in use when the screen narrows goes back to Select', async () => {
    const { resize } = setup(1280)
    await userEvent.click(screen.getByRole('button', { name: 'Wall' }))
    expect(screen.getByRole('button', { name: 'Wall' })).toHaveAttribute('aria-pressed', 'true')
    resize(390)
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
  })
})
