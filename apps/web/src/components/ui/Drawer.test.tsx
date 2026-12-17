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

  it('keeps Tab inside, ignoring what is hidden (a tab panel that is not showing)', async () => {
    render(
      <Drawer
        id="d"
        label="Details"
        onClose={() => {}}
        returnFocus={createRef()}
        fallbackFocus={createRef()}
      >
        <button>first</button>
        <button>last visible</button>
        <div hidden>
          <button>in a hidden panel</button>
        </div>
      </Drawer>,
    )
    screen.getByRole('button', { name: 'last visible' }).focus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'last visible' })).toHaveFocus()
  })

  it('names the dialog by a heading when it is given one', () => {
    setup({ labelledBy: 'title' })
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-labelledby', 'title')
  })
})
