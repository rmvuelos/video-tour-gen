import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { PreflightEditor } from './PreflightEditor'
import { clickAt, placeCanvas } from './plan-test-utils'

vi.mock('../scene/SceneView', () => ({ SceneView: () => null }))

function viewport(px: number) {
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  window.matchMedia = vi.fn((media: string) => {
    const rem = Number(/>= ([\d.]+)rem/.exec(media)![1])
    return {
      matches: px >= rem * 16,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }
  }) as unknown as typeof window.matchMedia
}

function setup(width = 1920) {
  viewport(width)
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PreflightEditor planUrl="/plan.png" widthPx={2400} heightPx={1200} declaredAreaM2={32} />
    </PreflightProvider>,
  )
  placeCanvas(screen.getByRole('application'))
  return { user }
}
const scaleRow = () => screen.getByRole('button', { name: /^Scale, 1 m = / })
const status = () => screen.getByRole('status')
const dialog = () => screen.getByRole('dialog', { name: 'Set the scale' })
const type = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, text: string) => {
  const field = within(dialog()).getByLabelText(label)
  await user.clear(field)
  await user.type(field, text)
}

beforeEach(() => {
  document.body.style.overflow = ''
})
afterEach(() => {
  document.documentElement.style.removeProperty('--breakpoint-editor')
  document.documentElement.style.removeProperty('--breakpoint-sheet')
  // @ts-expect-error jsdom does not define it, so it is removed to leave it that way
  delete window.matchMedia
})

describe('setting the scale from the inspector', () => {
  test('the Scale row opens the dialog, and the page behind it is inert', async () => {
    const { user } = setup()
    expect(scaleRow()).toHaveTextContent('1 m = 250 px · from area')
    await user.click(scaleRow())
    expect(dialog()).toBeInTheDocument()
    expect(screen.getByRole('application').closest('[inert]')).not.toBeNull()
  })

  test('typing the segment and its length sets the scale, says so and returns the focus', async () => {
    const { user } = setup()
    await user.click(scaleRow())
    await type(user, /^Point A x/, '200')
    await type(user, /^Point A y/, '1100')
    await type(user, /^Point B x/, '1200')
    await type(user, /^Point B y/, '1100')
    await type(user, /^Length/, '5')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(scaleRow()).toHaveTextContent('1 m = 200 px · from reference')
    expect(status()).toHaveTextContent(/scale set: 1 m = 200 px, from reference.*rescaled/i)
    expect(scaleRow()).toHaveFocus()
  })

  test('Ctrl+Z on the plan undoes it in one step, and says what was undone', async () => {
    const { user } = setup()
    await user.click(scaleRow())
    await user.click(screen.getByRole('tab', { name: 'From area' }))
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(scaleRow()).toHaveTextContent('from area')
    expect(status()).toHaveTextContent('The scale was already that.')
    screen.getByRole('application').focus()
    await user.keyboard('{Control>}z{/Control}')
    expect(status()).toHaveTextContent('Undone: scale changed')
  })

  test('Esc closes it without changing anything', async () => {
    const { user } = setup()
    await user.click(scaleRow())
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(scaleRow()).toHaveFocus()
  })
})

describe('setting the scale with the tool', () => {
  test('S, two clicks and the dialog opens with the segment, ready for its length', async () => {
    const { user } = setup()
    const canvas = screen.getByRole('application')
    canvas.focus()
    await user.keyboard('s')
    expect(screen.getByRole('button', { name: 'Scale' })).toHaveAttribute('aria-pressed', 'true')
    clickAt([1, 1])
    clickAt([5, 1])
    expect(dialog()).toBeInTheDocument()
    expect(within(dialog()).getByLabelText(/^Point A y/)).toHaveValue('850')
    expect(within(dialog()).getByLabelText(/^Point B x/)).toHaveValue('1450')
    expect(within(dialog()).getByLabelText(/^Length/)).toHaveFocus()
  })

  test('Trace it on the plan closes the dialog and picks the tool', async () => {
    const { user } = setup()
    await user.click(scaleRow())
    await user.click(screen.getByRole('button', { name: 'Trace it on the plan' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Scale' })).toHaveAttribute('aria-pressed', 'true')
    expect(status()).toHaveTextContent(
      'Scale tool: click both ends of a known length. Esc cancels.',
    )
    expect(screen.getByRole('application')).toHaveFocus()
  })

  test('Esc on a half traced segment says how to try again', async () => {
    const { user } = setup()
    screen.getByRole('application').focus()
    await user.keyboard('s')
    clickAt([1, 1])
    await user.keyboard('{Escape}')
    expect(status()).toHaveTextContent(
      'Segment discarded. Open Scale in the inspector to try again.',
    )
  })

  test('a click outside the plan image is refused at once', async () => {
    const { user } = setup()
    screen.getByRole('application').focus()
    await user.keyboard('s')
    clickAt([-2, 1]) // left of the origin of the plan, which sits at x = 200 px
    clickAt([-3, 1])
    expect(status()).toHaveTextContent('Click inside the plan')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('below 1280 px', () => {
  test('the dialog replaces the Details drawer instead of piling on it', async () => {
    const { user } = setup(1000)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.click(scaleRow())
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(dialog()).toBeInTheDocument()
  })

  test('closing the dialog sends the focus back to Details, which is still there', async () => {
    const { user } = setup(1000)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.click(scaleRow())
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Details' })).toHaveFocus()
  })

  test('the dialog is named by its heading', async () => {
    const { user } = setup(1000)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.click(scaleRow())
    expect(dialog()).toHaveAttribute('aria-labelledby')
    expect(dialog()).not.toHaveAttribute('aria-label')
  })
})
