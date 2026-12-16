import { render, screen } from '@testing-library/react'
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
  test('has only the Select tool, pressed, until the drawing tools arrive', () => {
    render(<ToolBar />)
    const bar = screen.getByRole('toolbar', { name: 'Tools' })
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(bar).toContainElement(buttons[0]!)
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
    // there is nothing to do with it yet: it shows a state, it does not offer an action
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-disabled', 'true')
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
