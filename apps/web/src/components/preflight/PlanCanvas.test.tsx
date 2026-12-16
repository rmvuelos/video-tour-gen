import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { cleanFlat, smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { PlanCanvas } from './PlanCanvas'

function setup(scene: Scene = smallFlat) {
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} />
    </PreflightProvider>,
  )
  return { user }
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// canvas names end with the provenance (", detected"), so a string is matched as a prefix
const item = (name: RegExp | string) =>
  screen.getByRole('button', {
    name: typeof name === 'string' ? new RegExp(`^${escape(name)}`) : name,
  })
const pressed = (name: RegExp | string) => item(name).getAttribute('aria-pressed')

describe('PlanCanvas structure', () => {
  test('is an application with a name and visible instructions linked to it', () => {
    setup()
    const app = screen.getByRole('application', { name: 'Floor plan' })
    const help = document.getElementById(app.getAttribute('aria-describedby')!)!
    expect(help).toBeVisible()
    expect(help).toHaveTextContent(/arrow keys/i)
    expect(help).toHaveTextContent(/enter/i)
    expect(help).toHaveTextContent(/esc/i)
  })

  test('shows the plan image behind the drawing at 60 percent', () => {
    setup()
    const image = document.querySelector('image')!
    expect(image.getAttribute('href')).toBe('/plan.png')
    expect(image.getAttribute('opacity')).toBe('0.6')
    expect(image.getAttribute('width')).toBe('2400')
    expect(image.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
  })

  test('draws no image when there is no plan', () => {
    render(
      <PreflightProvider initialScene={smallFlat}>
        <PlanCanvas planUrl={null} widthPx={2400} heightPx={1200} />
      </PreflightProvider>,
    )
    expect(document.querySelector('image')).toBeNull()
  })

  test('has one button per room, wall and opening', () => {
    setup()
    expect(document.querySelectorAll('[data-plan-item]')).toHaveLength(14)
    expect(item('Wall 1, 8.00 m')).toBeInTheDocument()
    expect(item('Door on wall 1, 0.90 m wide')).toBeInTheDocument()
  })

  test('labels each room with its name and area', () => {
    setup()
    expect(screen.getByText('Salón-cocina')).toBeInTheDocument()
    expect(screen.getByText('20 m²')).toBeInTheDocument()
  })

  test('numbers the photo pins that have a pose and marks the tour start', () => {
    setup()
    expect(screen.getByRole('img', { name: 'Photo 1' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Photo 2' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Photo 3' })).toBeNull()
    expect(screen.getByRole('img', { name: 'Tour start' })).toBeInTheDocument()
  })
})

test('the tour start arrow sits under the room labels, which stay legible', () => {
  setup()
  const arrow = screen.getByRole('img', { name: 'Tour start' })
  const label = screen.getByText('Salón-cocina')
  expect(arrow.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

describe('PlanCanvas colors by provenance', () => {
  const tone = (name: string) => item(name).getAttribute('data-tone')

  test('detected walls are accent', () => {
    setup()
    expect(tone('Wall 1, 8.00 m')).toBe('detected')
  })

  test('confirmed walls are ink', () => {
    setup(cleanFlat)
    expect(tone('Wall 1, 8.00 m')).toBe('confirmed')
  })

  test('low confidence is dashed in the warning color', () => {
    const scene = structuredClone(smallFlat)
    scene.levels[0]!.walls[0]!.prov = { source: 'detected', confidence: 0.4 }
    setup(scene)
    const wall = item('Wall 1, 8.00 m')
    expect(wall.getAttribute('data-tone')).toBe('review')
    const outline = wall.querySelector('polygon:not([data-contrast])')!
    expect(outline.getAttribute('stroke-dasharray')).toBeTruthy()
    expect(outline.getAttribute('class')).toMatch(/stroke-warning/)
  })
})

describe('PlanCanvas selection', () => {
  test('a click selects and highlights the element', async () => {
    const { user } = setup()
    expect(pressed('Wall 1, 8.00 m')).toBe('false')
    await user.click(item('Wall 1, 8.00 m'))
    expect(pressed('Wall 1, 8.00 m')).toBe('true')
    expect(document.querySelector('[data-halo="selected"]')).not.toBeNull()
  })

  test('selecting another element moves the selection', async () => {
    const { user } = setup()
    await user.click(item('Wall 1, 8.00 m'))
    await user.click(item(/^Room Dormitorio/))
    expect(pressed('Wall 1, 8.00 m')).toBe('false')
    expect(pressed(/^Room Dormitorio/)).toBe('true')
  })

  test('Escape clears the selection', async () => {
    const { user } = setup()
    await user.click(item(/^Room Baño/))
    await user.keyboard('{Escape}')
    expect(pressed(/^Room Baño/)).toBe('false')
  })

  test('a click on the empty plan clears it', async () => {
    const { user } = setup()
    await user.click(item(/^Room Baño/))
    await user.click(document.querySelector('image')!)
    expect(pressed(/^Room Baño/)).toBe('false')
  })

  test('says what is selected only through aria-pressed, with no second announcement', async () => {
    const { user } = setup()
    await user.click(item(/^Room Baño/))
    expect(pressed(/^Room Baño/)).toBe('true')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('PlanCanvas keyboard', () => {
  test('Tab goes to the canvas, then to one element, and the next Tab leaves', async () => {
    const { user } = setup()
    await user.tab()
    expect(screen.getByRole('application')).toHaveFocus()
    await user.tab()
    expect(item(/^Room Salón/)).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(pressed(/^Room Salón/)).toBe('true')
    await user.tab()
    expect(document.activeElement!.hasAttribute('data-plan-item')).toBe(false)
  })

  test('Space selects the focused element too', async () => {
    const { user } = setup()
    item(/^Room Dormitorio/).focus()
    await user.keyboard(' ')
    expect(pressed(/^Room Dormitorio/)).toBe('true')
  })

  test('only one element is a tab stop, and it follows the focus', async () => {
    const { user } = setup()
    const stops = () =>
      [...document.querySelectorAll('[data-plan-item]')].filter(
        (n) => n.getAttribute('tabindex') === '0',
      )
    expect(stops()).toHaveLength(1)
    expect(stops()[0]).toBe(item(/^Room Salón/))
    item(/^Room Salón/).focus()
    await user.keyboard('{ArrowRight}')
    expect(stops()).toHaveLength(1)
    expect(stops()[0]).toBe(item(/^Room Dormitorio/))
  })

  test('arrows walk the elements forward and back, and wrap around', async () => {
    const { user } = setup()
    item(/^Room Salón/).focus()
    await user.keyboard('{ArrowRight}')
    expect(item(/^Room Dormitorio/)).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(item(/^Room Baño/)).toHaveFocus()
    await user.keyboard('{ArrowLeft}{ArrowUp}')
    expect(item(/^Room Salón/)).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(item('Wall 6, 3.00 m')).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(item(/^Room Salón/)).toHaveFocus()
  })

  test('an arrow from the canvas itself goes to the first element', async () => {
    const { user } = setup()
    screen.getByRole('application').focus()
    await user.keyboard('{ArrowRight}')
    expect(item(/^Room Salón/)).toHaveFocus()
  })

  test('the focused element gets a ring in the top layer, above every wall', () => {
    setup()
    expect(document.querySelector('[data-halo="focus"]')).toBeNull()
    act(() => item(/^Room Salón/).focus())
    const halo = document.querySelector('[data-halo="focus"]')!
    expect(halo).not.toBeNull()
    expect(document.querySelector('svg')!.lastElementChild).toBe(halo.closest('[data-halo-layer]'))
    act(() => item(/^Room Salón/).blur())
    expect(document.querySelector('[data-halo="focus"]')).toBeNull()
  })

  test('other keys do nothing', async () => {
    const { user } = setup()
    item(/^Room Salón/).focus()
    await user.keyboard('a')
    expect(pressed(/^Room Salón/)).toBe('false')
  })
})

describe('PlanCanvas provenance without color', () => {
  test('names the provenance of each element', () => {
    const scene = structuredClone(smallFlat)
    scene.levels[0]!.walls[0]!.prov = { source: 'detected', confidence: 0.4 }
    setup(scene)
    expect(screen.getByRole('button', { name: 'Wall 1, 8.00 m, needs review' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Wall 2, 4.00 m, detected' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Wall 6, 3.00 m, confirmed' })).toBeInTheDocument()
  })

  test('detected walls have their own outline, not the dashes of review', () => {
    setup()
    const outline = item('Wall 2').querySelector('polygon[data-outline="detected"]')!
    expect(outline).not.toBeNull()
    expect(outline.getAttribute('stroke-dasharray')).not.toBe('6 4')
  })

  test('has a key with the three line styles under the plan', () => {
    setup()
    const key = screen.getByRole('list', { name: 'Line key' })
    expect(key).toHaveTextContent('Confirmed')
    expect(key).toHaveTextContent('Detected')
    expect(key).toHaveTextContent('Needs review')
  })

  test('lines have a light outline so they read on a dark plan', () => {
    setup()
    expect(item('Wall 1').querySelector('[data-contrast]')).not.toBeNull()
  })
})
