import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { PreflightEditor } from './PreflightEditor'

// jsdom has no WebGL: the 3D view is a placeholder that says what scene it got.
vi.mock('../scene/SceneView', () => ({
  SceneView: ({ scene }: { scene: Scene }) => (
    <div data-testid="scene-3d">{`${scene.levels[0]!.walls.length} walls`}</div>
  ),
}))

// jsdom has no CSS or viewport: the breakpoint tokens and matchMedia stand in for both.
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

function setup(width: number, scene: Scene = smallFlat) {
  viewport(width)
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <PreflightEditor planUrl="/plan.png" widthPx={2400} heightPx={1200} declaredAreaM2={32} />
    </PreflightProvider>,
  )
  return { user }
}
const view = () => {
  const [x, y, w, h] = document
    .querySelector('svg')!
    .getAttribute('viewBox')!
    .split(' ')
    .map(Number)
  return { cx: x! + w! / 2, cy: y! + h! / 2 }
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

describe('wide screens (1280 and up)', () => {
  test('put the canvas and the inspector side by side, with no Details button', () => {
    setup(1920)
    expect(screen.getByRole('application', { name: 'Floor plan' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Inspector' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('pass the declared area to the inspector', () => {
    setup(1920)
    expect(screen.getByText('32.0 m² of 32 m² (usable)')).toBeInTheDocument()
  })

  test('show the chips, the tool bar and the view toggle over the canvas', () => {
    setup(1920)
    expect(screen.getByText('4 items to review')).toBeInTheDocument()
    expect(screen.getByText('3 / 3 photos assigned')).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: 'Tools' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument()
  })

  test('Show on a review item selects it and centres the canvas on it', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByText('To review', { selector: 'summary *' }))
    await user.click(screen.getByRole('button', { name: 'Show Window on wall 3' }))
    expect(screen.getByRole('button', { name: /^Window on wall 3, 1.20 m wide/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(view().cx).toBeCloseTo(200 + 6.5 / 0.004, 6)
    expect(view().cy).toBeCloseTo(1100 - 4 / 0.004, 6)
  })
})

describe('the 3D preview', () => {
  test('replaces the plan with the 3D view of the draft, and the toggle brings the plan back', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByRole('button', { name: '3D preview' }))
    expect(await screen.findByTestId('scene-3d')).toHaveTextContent('6 walls')
    expect(screen.queryByRole('application')).toBeNull()
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(screen.getByText('4 items to review')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '3D preview' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Plan' }))
    expect(screen.getByRole('application', { name: 'Floor plan' })).toBeInTheDocument()
  })
})

describe.each([
  ['medium screens (768 to 1279)', 1000, 'right'],
  ['small screens (under 768)', 500, 'bottom'],
] as const)('%s', (_name, width, side) => {
  test(`keep the inspector out until Details opens it as a ${side} drawer`, async () => {
    const { user } = setup(width)
    expect(screen.queryByRole('region', { name: 'Inspector' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Details' }))
    const drawer = screen.getByRole('dialog', { name: 'Details' })
    expect(drawer).toHaveAttribute('data-side', side)
    expect(within(drawer).getByRole('region', { name: 'Inspector' })).toBeInTheDocument()
    expect(screen.getByRole('application').closest('[inert]')).not.toBeNull()
  })

  test('close it with Escape or its button, and the focus returns to Details', async () => {
    const { user } = setup(width)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Details' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.click(screen.getByRole('button', { name: 'Close details' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('Show closes the drawer so the centred element can be seen', async () => {
    const { user } = setup(width)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.click(screen.getByText('To review', { selector: 'summary *' }))
    await user.click(screen.getByRole('button', { name: 'Show Window on wall 3' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view().cx).toBeCloseTo(200 + 6.5 / 0.004, 6)
  })
})
