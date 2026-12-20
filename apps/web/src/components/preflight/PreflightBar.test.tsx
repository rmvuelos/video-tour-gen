import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { PreflightBar } from './PreflightBar'

const handlers = () => ({
  onBack: vi.fn(),
  onApprove: vi.fn(),
  onBlocked: vi.fn(),
  onEdit: vi.fn(),
  onOpenTour: vi.fn(),
})
const bar = (props: Partial<React.ComponentProps<typeof PreflightBar>> = {}) => {
  const on = handlers()
  const view = render(
    <PreflightBar mode="editing" help={[]} approving={false} version={null} {...on} {...props} />,
  )
  return { on, user: userEvent.setup(), unmount: view.unmount }
}
const approve = () => screen.getByRole('button', { name: /^Approve & generate/ })

describe('PreflightBar, editing', () => {
  test('says it is ready and approves when nothing is missing', async () => {
    const { on, user } = bar()
    expect(screen.getByText('Ready to approve.')).toBeInTheDocument()
    expect(approve()).not.toHaveAttribute('aria-disabled')
    await user.click(approve())
    expect(on.onApprove).toHaveBeenCalledOnce()
  })

  test('lists what is missing, ties it to the button and does not approve', async () => {
    const { on, user } = bar({ help: ['Set the scale', '2 photos without a room'] })
    const help = screen.getByText('Before you can approve: Set the scale, 2 photos without a room.')
    expect(approve()).toHaveAttribute('aria-disabled', 'true')
    expect(approve()).toHaveAttribute('aria-describedby', help.id)
    expect(approve()).toHaveAccessibleDescription(help.textContent!)
    approve().focus()
    expect(approve()).toHaveFocus() // still reachable: aria-disabled is not disabled
    await user.keyboard('{Enter}')
    await user.click(approve())
    expect(on.onApprove).not.toHaveBeenCalled()
    // the press is answered out loud, with what is missing, once for each press
    expect(on.onBlocked).toHaveBeenCalledTimes(2)
    expect(on.onBlocked).toHaveBeenCalledWith(
      'Before you can approve: Set the scale, 2 photos without a room.',
    )
  })

  test('does not answer a press when nothing blocks it', async () => {
    const { on, user } = bar()
    await user.click(approve())
    expect(on.onBlocked).not.toHaveBeenCalled()
  })

  test('does not make the text a live region: it is said when asked, not when it changes', () => {
    bar({ help: ['Set the scale'] })
    expect(screen.getByText(/^Before you can approve/)).not.toHaveAttribute('aria-live')
    expect(screen.getByText(/^Before you can approve/)).not.toHaveAttribute('role')
  })

  test('says nothing changed since the approved version, and does not approve again', async () => {
    const { on, user } = bar({ version: 2, unchanged: true })
    expect(screen.getByText('No changes since v2.')).toBeInTheDocument()
    await user.click(approve())
    expect(on.onApprove).not.toHaveBeenCalled()
  })

  test('is busy while approving and ignores a second press', async () => {
    const { on, user } = bar({ approving: true })
    expect(screen.getByRole('button', { name: /^Approving/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await user.click(screen.getByRole('button', { name: /^Approving/ }))
    expect(on.onApprove).not.toHaveBeenCalled()
  })

  test('goes back to the uploads', async () => {
    const { on, user } = bar()
    await user.click(screen.getByRole('button', { name: 'Back to uploads' }))
    expect(on.onBack).toHaveBeenCalledOnce()
  })
})

describe('PreflightBar, approved', () => {
  test('offers to edit the plan or open the 3D tour, and nothing else', async () => {
    const { on, user } = bar({ mode: 'approved', version: 1 })
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Back to uploads' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit plan' }))
    await user.click(screen.getByRole('button', { name: /Open 3D tour/ }))
    expect(on.onEdit).toHaveBeenCalledOnce()
    expect(on.onOpenTour).toHaveBeenCalledOnce()
  })
})

describe('PreflightBar height', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.documentElement.style.removeProperty('--bar-h')
  })

  // a ResizeObserver the test drives: the page scrolls to a focused field under the bar by this
  function observed() {
    let report: (height: number) => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          report = (blockSize) =>
            cb(
              [{ borderBoxSize: [{ blockSize }] } as unknown as ResizeObserverEntry],
              this as never,
            )
        }
        observe() {}
        disconnect() {}
      },
    )
    return (height: number) => act(() => report(height))
  }
  const read = () => document.documentElement.style.getPropertyValue('--bar-h')

  test('publishes its own height, which changes with a long help text', () => {
    const resize = observed()
    bar({ help: ['Set the scale'] })
    resize(72)
    expect(read()).toBe('72px')
    resize(148) // the help wraps on a narrow tablet
    expect(read()).toBe('148px')
  })

  test('takes it back when it goes away', () => {
    const resize = observed()
    const { unmount } = bar()
    resize(72)
    unmount()
    expect(read()).toBe('')
  })
})
