import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { ChipRow, PhotosChip, ReviewChip, ToolBar, ViewToggle } from './PlanOverlays'

describe('ReviewChip', () => {
  test('counts what needs review, with a warning dot', () => {
    render(<ReviewChip count={4} />)
    expect(screen.getByText('4 items to review')).toBeInTheDocument()
    expect(document.querySelector('[data-dot]')).toHaveClass('bg-warning')
  })

  test('says it in the singular', () => {
    render(<ReviewChip count={1} />)
    expect(screen.getByText('1 item to review')).toBeInTheDocument()
  })

  test('is calm with a green dot when nothing is left', () => {
    render(<ReviewChip count={0} />)
    expect(screen.getByText('Nothing to review')).toBeInTheDocument()
    expect(document.querySelector('[data-dot]')).toHaveClass('bg-success')
  })

  test('the dot is decorative', () => {
    render(<ReviewChip count={2} />)
    expect(document.querySelector('[data-dot]')).toHaveAttribute('aria-hidden', 'true')
  })
})

test('PhotosChip shows how many photos have a room', () => {
  render(<PhotosChip assigned={3} total={5} />)
  expect(screen.getByText('3 / 5 photos assigned')).toBeInTheDocument()
})

describe('ToolBar', () => {
  test('has one icon button per tool, with the current one pressed', () => {
    render(<ToolBar tool="wall" onTool={() => {}} />)
    const bar = screen.getByRole('toolbar', { name: 'Tools' })
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Select',
      'Wall',
      'Door',
      'Window',
      'Room',
      'Scale',
      'Tour start',
    ])
    buttons.forEach((b) => expect(bar).toContainElement(b))
    expect(screen.getByRole('button', { name: 'Wall' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'false')
  })

  test('each button is at least 40 px, names its key and has a tooltip with it', () => {
    render(<ToolBar tool="select" onTool={() => {}} />)
    for (const [name, key] of [
      ['Select', 'V'],
      ['Wall', 'W'],
      ['Door', 'D'],
      ['Window', 'N'],
      ['Room', 'R'],
      ['Scale', 'S'],
      ['Tour start', 'T'],
    ]) {
      const button = screen.getByRole('button', { name: name! })
      expect(button).toHaveClass('min-h-10', 'min-w-10')
      expect(button).toHaveAttribute('aria-keyshortcuts', key)
      expect(screen.getByText(`${name} (${key})`)).toBeInTheDocument()
    }
  })

  test('the current tool is as plain to see as the current view: filled with the action colour', () => {
    render(<ToolBar tool="wall" onTool={() => {}} />)
    expect(screen.getByRole('button', { name: 'Wall' })).toHaveClass(
      'bg-action',
      'text-fg-on-action',
    )
    expect(screen.getByRole('button', { name: 'Select' })).not.toHaveClass('bg-action')
  })

  test('the tooltip can be reached with the pointer, and Esc hides it until the pointer leaves', async () => {
    render(<ToolBar tool="select" onTool={() => {}} />)
    const tip = screen.getByText('Wall (W)').closest('[data-tooltip]')!
    expect(tip).not.toHaveClass('pointer-events-none')
    expect(tip).toHaveClass('pt-2') // no gap between the button and its tooltip
    expect(tip).toHaveClass('group-hover:block')
    screen.getByRole('button', { name: 'Wall' }).focus()
    await userEvent.keyboard('{Escape}')
    expect(tip).not.toHaveClass('group-hover:block', 'group-focus-visible:block')
    await userEvent.unhover(screen.getByRole('toolbar'))
    fireEvent.pointerLeave(screen.getByRole('toolbar'))
    expect(tip).toHaveClass('group-hover:block')
  })

  test('the bar is described by a list of the shortcuts', () => {
    render(<ToolBar tool="select" onTool={() => {}} />)
    const help = document.getElementById(
      screen.getByRole('toolbar').getAttribute('aria-describedby')!,
    )!
    expect(help).toHaveTextContent('V Select')
    expect(help).toHaveTextContent('W Wall')
    expect(help).toHaveTextContent('R Room')
  })

  test('a letter with Shift is not a tool', async () => {
    const onTool = vi.fn()
    render(<ToolBar tool="select" onTool={onTool} />)
    screen.getByRole('button', { name: 'Select' }).focus()
    await userEvent.keyboard('{Shift>}w{/Shift}')
    expect(onTool).not.toHaveBeenCalled()
  })

  test('a click picks the tool', async () => {
    const onTool = vi.fn()
    render(<ToolBar tool="select" onTool={onTool} />)
    await userEvent.click(screen.getByRole('button', { name: 'Room' }))
    expect(onTool).toHaveBeenCalledWith('room')
  })

  test('the letter of a tool picks it with the focus on the bar, and modifiers do not', async () => {
    const onTool = vi.fn()
    render(<ToolBar tool="select" onTool={onTool} />)
    screen.getByRole('button', { name: 'Select' }).focus()
    await userEvent.keyboard('w')
    await userEvent.keyboard('{Control>}r{/Control}')
    await userEvent.keyboard('x')
    expect(onTool.mock.calls).toEqual([['wall']])
  })
})

describe('ViewToggle', () => {
  test('shows which view is on and switches', async () => {
    const onChange = vi.fn()
    render(<ViewToggle mode="plan" onChange={onChange} />)
    expect(screen.getByRole('group', { name: 'View' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '3D preview' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await userEvent.click(screen.getByRole('button', { name: '3D preview' }))
    expect(onChange).toHaveBeenCalledWith('3d')
    await userEvent.click(screen.getByRole('button', { name: 'Plan' }))
    expect(onChange).toHaveBeenLastCalledWith('plan')
  })

  test('marks 3D preview when it is on', () => {
    render(<ViewToggle mode="3d" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: '3D preview' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

test('ChipRow puts the chips at the corners and anything else between them', () => {
  render(
    <ChipRow left={<span>left</span>} right={<span>right</span>}>
      <span>middle</span>
    </ChipRow>,
  )
  expect(screen.getAllByText(/left|middle|right/).map((n) => n.textContent)).toEqual([
    'left',
    'middle',
    'right',
  ])
})
