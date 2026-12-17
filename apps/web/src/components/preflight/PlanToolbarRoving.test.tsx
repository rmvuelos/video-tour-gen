import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { ToolBar } from './PlanOverlays'

const stops = () =>
  within(screen.getByRole('toolbar'))
    .getAllByRole('button')
    .filter((b) => b.tabIndex === 0)

describe('ToolBar, as one tab stop', () => {
  test('only the current tool is in the tab order', () => {
    render(
      <>
        <button>before</button>
        <ToolBar tool="room" onTool={() => {}} />
        <button>after</button>
      </>,
    )
    expect(stops().map((b) => b.getAttribute('aria-label'))).toEqual(['Room'])
  })

  test('one Tab goes in and the next goes out, however many tools there are', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button>before</button>
        <ToolBar tool="select" onTool={() => {}} />
        <button>after</button>
      </>,
    )
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus()
  })

  test('the arrows move the focus along the bar, around the ends, without picking a tool', async () => {
    const onTool = vi.fn()
    const user = userEvent.setup()
    render(<ToolBar tool="select" onTool={onTool} />)
    screen.getByRole('button', { name: 'Select' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: 'Wall' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('button', { name: 'Tour start' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus()
    expect(onTool).not.toHaveBeenCalled()
  })

  test('Home and End go to the first and the last tool', async () => {
    const user = userEvent.setup()
    render(<ToolBar tool="door" onTool={() => {}} />)
    screen.getByRole('button', { name: 'Door' }).focus()
    await user.keyboard('{End}')
    expect(screen.getByRole('button', { name: 'Tour start' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus()
  })

  test('the tab stop is where the focus was left, until the tool changes', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<ToolBar tool="select" onTool={() => {}} />)
    screen.getByRole('button', { name: 'Select' }).focus()
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(stops().map((b) => b.getAttribute('aria-label'))).toEqual(['Door'])
    rerender(<ToolBar tool="room" onTool={() => {}} />)
    expect(stops().map((b) => b.getAttribute('aria-label'))).toEqual(['Door'])
  })

  test('the up and down arrows do not move along a horizontal bar', async () => {
    const user = userEvent.setup()
    render(<ToolBar tool="select" onTool={() => {}} />)
    screen.getByRole('button', { name: 'Select' }).focus()
    await user.keyboard('{ArrowDown}{ArrowUp}')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus()
  })
})

describe('ToolBar, with fewer tools', () => {
  test('shows only the tools it is given, and the arrows keep to them', async () => {
    const user = userEvent.setup()
    render(<ToolBar tool="select" tools={['select', 'start']} onTool={() => {}} />)
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Select',
      'Tour start',
    ])
    screen.getByRole('button', { name: 'Select' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: 'Tour start' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus()
  })

  test('lists only those shortcuts and asks for no tool that is not there', async () => {
    const onTool = vi.fn()
    const user = userEvent.setup()
    render(<ToolBar tool="select" tools={['select', 'start']} onTool={onTool} />)
    expect(screen.getByRole('toolbar')).toHaveAccessibleDescription(
      'Shortcuts: V Select, T Tour start',
    )
    screen.getByRole('button', { name: 'Select' }).focus()
    await user.keyboard('w')
    await user.keyboard('t')
    expect(onTool.mock.calls).toEqual([['start']])
  })

  test('the tab stop is the first tool when the current one is not on the bar', () => {
    render(<ToolBar tool="wall" tools={['select', 'start']} onTool={() => {}} />)
    expect(stops().map((b) => b.getAttribute('aria-label'))).toEqual(['Select'])
  })
})
