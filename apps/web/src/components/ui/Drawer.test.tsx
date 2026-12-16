import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Drawer } from './Drawer'

function setup(props: Partial<Parameters<typeof Drawer>[0]> = {}) {
  const onClose = vi.fn()
  render(
    <Drawer
      id="d"
      label="Details"
      onClose={onClose}
      returnFocus={createRef()}
      fallbackFocus={createRef()}
      {...props}
    >
      <p>content</p>
    </Drawer>,
  )
  return { onClose }
}

describe('Drawer', () => {
  it('slides in from the left and closes with "Close menu" by default', async () => {
    const { onClose } = setup()
    expect(screen.getByRole('dialog', { name: 'Details' })).toHaveAttribute('data-side', 'left')
    await userEvent.click(screen.getByRole('button', { name: 'Close menu' }))
    expect(onClose).toHaveBeenCalled()
  })

  it.each(['right', 'bottom'] as const)('can come from the %s', (side) => {
    setup({ side })
    expect(screen.getByRole('dialog')).toHaveAttribute('data-side', side)
  })

  it('names its close button for what it holds', () => {
    setup({ side: 'right', closeLabel: 'Close details' })
    expect(screen.getByRole('button', { name: 'Close details' })).toBeInTheDocument()
  })
})
