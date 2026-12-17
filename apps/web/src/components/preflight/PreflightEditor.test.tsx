import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { asThumbUrl } from '../../lib/preflight/thumb-url'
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
// A viewport that can change width while the editor is open.
function resizable(initial: number) {
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  let px = initial
  const changes = new Set<() => void>()
  const lists = new Map<string, MediaQueryList>()
  window.matchMedia = vi.fn((media: string) => {
    const rem = Number(/>= ([\d.]+)rem/.exec(media)![1])
    const list = lists.get(media) ?? {
      get matches() {
        return px >= rem * 16
      },
      media,
      addEventListener: (_: string, cb: () => void) => changes.add(cb),
      removeEventListener: (_: string, cb: () => void) => changes.delete(cb),
    }
    lists.set(media, list as unknown as MediaQueryList)
    return list
  }) as unknown as typeof window.matchMedia
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PreflightEditor planUrl="/plan.png" widthPx={2400} heightPx={1200} declaredAreaM2={32} />
    </PreflightProvider>,
  )
  return {
    user,
    resize: (next: number) => {
      px = next
      act(() => changes.forEach((cb) => cb()))
    },
  }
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

describe('confirming what needs review', () => {
  test('the chip and the status follow each confirmation, and the last one turns the chip green', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByText('To review', { selector: 'summary *' }))
    expect(screen.getByText('4 items to review')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm Window on wall 3' }))
    expect(screen.getByText('3 items to review')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Confirmed: Window on wall 3. 3 items left to review.',
    )
    for (const name of ['Name of room Dormitorio', 'Position of photo 1', 'Room of photo 3']) {
      await user.click(screen.getByRole('button', { name: `Confirm ${name}` }))
    }
    expect(screen.getByText('Nothing to review')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Nothing left to review.')
  })
})

describe('assigning photos', () => {
  test('the photos chip and the status follow an assignment', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByText('Photos', { selector: 'summary *' }))
    await user.selectOptions(screen.getByLabelText('Room of photo 3'), 'No room')
    expect(screen.getByText('2 / 3 photos assigned')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Photo 3 has no room. 2 / 3 photos assigned.',
    )
  })

  test('shows the thumbnails it is given', async () => {
    viewport(1920)
    const { photos } = smallFlat
    render(
      <PreflightProvider initialScene={smallFlat}>
        <PreflightEditor
          planUrl="/plan.png"
          widthPx={2400}
          heightPx={1200}
          photoThumbs={{ [photos[0]!.fileId]: asThumbUrl('/derived/one.jpg') }}
        />
      </PreflightProvider>,
    )
    await userEvent.click(screen.getByText('Photos', { selector: 'summary *' }))
    expect(document.querySelector('img[src="/derived/one.jpg"]')).not.toBeNull()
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

describe('widening the window with the Details drawer open', () => {
  test('closes the drawer and leaves the editor usable, not inert', async () => {
    const { user, resize } = resizable(1000)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByRole('dialog', { name: 'Details' })).toBeInTheDocument()
    resize(1400)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Inspector' })).toBeInTheDocument()
    expect(document.querySelector('[inert]')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
  })

  test('narrowing again does not bring the drawer back by itself', async () => {
    const { user, resize } = resizable(1000)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    resize(1400)
    resize(1000)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('[inert]')).toBeNull()
  })
})

describe('announcements and focus', () => {
  test('a status region is there in plan mode and in 3D mode', async () => {
    const { user } = setup(1920)
    expect(screen.getByRole('status')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '3D preview' }))
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  test('Show says where it went and puts the focus on that element of the plan', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByText('To review', { selector: 'summary *' }))
    await user.click(screen.getByRole('button', { name: 'Show Window on wall 3' }))
    expect(screen.getByRole('status')).toHaveTextContent('Centered on Window on wall 3')
    expect(screen.getByRole('button', { name: /^Window on wall 3, 1.20 m wide/ })).toHaveFocus()
  })

  test('on a narrow screen the focus goes to the element, not back to Details', async () => {
    const { user } = setup(500)
    await user.click(screen.getByRole('button', { name: 'Details' }))
    await user.click(screen.getByText('To review', { selector: 'summary *' }))
    await user.click(screen.getByRole('button', { name: 'Show Window on wall 3' }))
    expect(screen.getByRole('button', { name: /^Window on wall 3, 1.20 m wide/ })).toHaveFocus()
  })

  test('clearing the selection is announced', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByRole('button', { name: /^Room Baño.*confirmed$/ }))
    expect(screen.getByRole('status')).toHaveTextContent(/selected\. Arrows move it/)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('status')).toHaveTextContent('Selection cleared')
  })

  test('what Delete and undo say is not replaced by "Selection cleared"', async () => {
    const { user } = setup(1920)
    const room = screen.getByRole('button', { name: /^Room Baño.*confirmed$/ })
    await user.click(room)
    await user.keyboard('{Delete}')
    expect(screen.getByRole('status')).toHaveTextContent(/^Room deleted/)
    await user.keyboard('{Control>}z{/Control}')
    expect(screen.getByRole('status')).toHaveTextContent('Undone: room deleted')
  })

  test('the same message twice is a new node, so a screen reader says it again', async () => {
    const { user } = setup(1920)
    const baño = () => screen.getByRole('button', { name: /^Room Baño.*confirmed$/ })
    await user.click(baño())
    await user.keyboard('{Escape}')
    const first = screen.getByText('Selection cleared')
    await user.click(baño())
    await user.keyboard('{Escape}')
    const second = screen.getByText('Selection cleared')
    expect(second).not.toBe(first)
  })

  test('coming back from 3D does not centre on the old request again', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByText('To review', { selector: 'summary *' }))
    await user.click(screen.getByRole('button', { name: 'Show Window on wall 3' }))
    await user.click(screen.getByRole('button', { name: '3D preview' }))
    await user.click(screen.getByRole('button', { name: 'Plan' }))
    expect(view().cx).toBeCloseTo(1200, 6) // the whole plan, not the window
  })
})

describe('Details button', () => {
  test('points at the drawer it opens', async () => {
    const { user } = setup(1000)
    const button = screen.getByRole('button', { name: 'Details' })
    expect(button).toHaveAttribute('aria-controls', 'preflight-details')
    await user.click(button)
    expect(screen.getByRole('dialog', { name: 'Details' })).toHaveAttribute(
      'id',
      'preflight-details',
    )
  })
})

describe('small screens reflow (320 px)', () => {
  test('the tool bar row wraps, and leaves the canvas below the sm breakpoint', () => {
    setup(320)
    const row = screen.getByRole('toolbar', { name: 'Tools' }).parentElement!
    expect(row).toHaveClass('flex-wrap', 'max-sm:static')
  })

  test('the chips leave the canvas too', () => {
    setup(320)
    const chips = screen.getByText('4 items to review').closest('p')!.parentElement!
    expect(chips).toHaveClass('max-sm:static')
  })
})

describe('the controls do not crowd the chips', () => {
  test('the zoom and move buttons sit under the plan, not in the chip row over it', () => {
    setup(1280)
    const controls = screen.getByRole('group', { name: 'Zoom' })
    expect(controls.closest('.absolute')).toBeNull()
    expect(controls.closest('.max-sm\\:static')).toBeNull()
  })
})

describe('tools', () => {
  test('a key on the canvas picks the tool, shows it pressed and says it', async () => {
    const { user } = setup(1920)
    screen.getByRole('application', { name: 'Floor plan' }).focus()
    await user.keyboard('w')
    expect(screen.getByRole('button', { name: 'Wall' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('status')).toHaveTextContent('Wall tool')
    await user.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('the same keys typed in a text field of the inspector change nothing', async () => {
    const { user } = setup(1920)
    await user.click(screen.getByText('All elements', { selector: 'summary *' }))
    await user.click(
      within(screen.getByRole('list', { name: 'All elements' })).getByRole('button', {
        name: /^Room Baño/,
      }),
    )
    await user.type(screen.getByLabelText('Name'), 'wvr')
    expect(screen.getByLabelText('Name')).toHaveValue('Bañowvr')
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  })
})
