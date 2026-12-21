import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { cleanFlat, smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { Inspector } from './Inspector'

function Selected() {
  const { state } = usePreflight()
  return <output data-testid="selection">{JSON.stringify(state.selection)}</output>
}

function setup(scene: Scene = smallFlat, props: Parameters<typeof Inspector>[0] = {}) {
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <Inspector {...props} />
      <Selected />
    </PreflightProvider>,
  )
  return { user }
}
const row = (label: string) => screen.getByText(label).closest('[data-row]') as HTMLElement
const open = (user: ReturnType<typeof userEvent.setup>, label: string) =>
  user.click(screen.getByText(label, { selector: 'summary *' }))
const selection = () => screen.getByTestId('selection').textContent

describe('Inspector without a selection', () => {
  test('has the frame heading and eyebrow', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Scene' })).toBeInTheDocument()
    expect(screen.getByText('Edit your space')).toBeInTheDocument()
  })

  test('shows the scale, floor area and wall height', () => {
    setup(smallFlat, { declaredAreaM2: 32 })
    expect(row('Scale')).toHaveTextContent('1 m = 250 px · from area')
    expect(row('Floor area')).toHaveTextContent('32.0 m² of 32 m² (usable)')
    expect(screen.getByLabelText('Wall height (m)')).toHaveValue('2.50')
    expect(row('Photos')).toHaveTextContent('3 / 3 assigned')
  })

  test('warns in the warning color when the scale is missing, and says what is drawn', () => {
    setup({ ...smallFlat, plan: null })
    const scale = row('Scale')
    expect(scale).toHaveTextContent('Set it')
    expect(within(scale).getByText('Set it').closest('[data-value]')).toHaveClass('text-warning')
    expect(screen.getByText(/default scale/i)).toBeInTheDocument()
  })

  test('the Scale row is a button that asks for the dialog, with its value in the name', async () => {
    const onOpenScale = vi.fn()
    const { user } = setup(smallFlat, { onOpenScale })
    const button = screen.getByRole('button', { name: 'Scale, 1 m = 250 px · from area' })
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    await user.click(button)
    expect(onOpenScale).toHaveBeenCalledWith(button)
  })

  test('with no plan there is no scale to set, so the row is only text', () => {
    setup({ ...smallFlat, plan: null })
    expect(screen.queryByRole('button', { name: /^Scale/ })).toBeNull()
  })

  test('warns when the rooms are far from the declared area', () => {
    setup(smallFlat, { declaredAreaM2: 45 })
    expect(row('Floor area').querySelector('[data-value]')).toHaveClass('text-warning')
  })

  test('lists the rooms with name, type and area when opened', async () => {
    const { user } = setup()
    expect(row('Rooms')).toHaveTextContent('3')
    await open(user, 'Rooms')
    expect(screen.getByText('Salón-cocina · Living kitchen · 20.0 m²')).toBeVisible()
    expect(screen.getByText('Baño · Bathroom · 4.8 m²')).toBeVisible()
  })

  test('an unnamed room is listed by its type, without repeating it', async () => {
    const scene = structuredClone(smallFlat)
    scene.levels[0]!.rooms[1]!.name = ''
    const { user } = setup(scene)
    await open(user, 'Rooms')
    expect(screen.getByText(/^Bedroom · \d+\.\d m²$/)).toBeVisible()
  })

  test('lists what needs review, and Show selects it and centres on it', async () => {
    const onCenter = vi.fn()
    const { user } = setup(smallFlat, { onCenter })
    expect(row('To review')).toHaveTextContent('4')
    await open(user, 'To review')
    const list = screen.getByRole('list', { name: 'To review' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)
    expect(within(list).getByText('Window on wall 3')).toBeVisible()
    await user.click(within(list).getByRole('button', { name: 'Show Window on wall 3' }))
    expect(selection()).toContain('"opening"')
    expect(onCenter).toHaveBeenCalledWith([6.5, 4], 'Window on wall 3')
  })

  test('Show works without a centring handler, and selects only when there is no place', async () => {
    const { user } = setup()
    await open(user, 'To review')
    await user.click(screen.getByRole('button', { name: 'Show Room of photo 3' }))
    expect(selection()).toContain('"photo"')
  })

  test('says so when nothing needs review', async () => {
    const { user } = setup(cleanFlat)
    expect(row('To review')).toHaveTextContent('0')
    await open(user, 'To review')
    expect(screen.getByText('Nothing to review.')).toBeVisible()
  })

  test('shows the materials as read-only pills with their color', () => {
    setup()
    const list = screen.getByRole('list', { name: 'Materials' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Pared', 'Madera', 'Baldosa'])
    expect(
      within(list).getByText('Madera').parentElement!.querySelector('[data-swatch]'),
    ).toHaveStyle({
      backgroundColor: '#B08560',
    })
  })

  test('has every element as a button in a list, the text alternative to the drawing', async () => {
    const { user } = setup()
    await open(user, 'All elements')
    const list = screen.getByRole('list', { name: 'All elements' })
    expect(within(list).getAllByRole('button')).toHaveLength(15) // the ones that can be selected
    // photo pins and the tour start are listed too, with their data, as plain text
    expect(within(list).getAllByRole('listitem')).toHaveLength(18)
    expect(within(list).getByText('Photo 1, in Salón-cocina')).toBeInTheDocument()
    expect(within(list).getByText('Tour start')).toBeInTheDocument()
    await user.click(within(list).getByRole('button', { name: 'Wall 1, 8.00 m' }))
    expect(selection()).toBe('{"kind":"wall","id":"w_s"}')
  })
})

describe('Inspector with a selection', () => {
  async function select(name: string | RegExp) {
    const { user } = setup()
    await open(user, 'All elements')
    await user.click(screen.getByRole('button', { name }))
    return user
  }

  test('shows the title and the data of the element, and nothing of the scene', async () => {
    await select('Wall 1, 8.00 m')
    expect(screen.getByRole('heading', { name: 'Wall' })).toBeInTheDocument()
    expect(screen.getByLabelText('Length (m)')).toHaveValue('8.00')
    expect(screen.getByLabelText('Thickness (m)')).toHaveValue('0.20')
    expect(screen.queryByText('Floor area')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Materials' })).toBeNull()
  })

  test('titles an opening by its type', async () => {
    await select('Window on wall 3, 1.20 m wide')
    expect(screen.getByRole('heading', { name: 'Window' })).toBeInTheDocument()
    expect(screen.getByLabelText('Sill (m)')).toHaveValue('0.90')
  })

  test('goes back to the scene', async () => {
    const user = await select(/^Room Baño/)
    await user.click(screen.getByRole('button', { name: 'Back to scene' }))
    expect(selection()).toBe('null')
    expect(screen.getByRole('heading', { name: 'Scene' })).toBeInTheDocument()
  })

  test('moves the focus to the new heading, so it is not lost with the list', async () => {
    await select('Wall 1, 8.00 m')
    expect(screen.getByRole('heading', { name: 'Wall' })).toHaveFocus()
  })

  test('and back to the scene heading', async () => {
    const user = await select('Wall 1, 8.00 m')
    await user.click(screen.getByRole('button', { name: 'Back to scene' }))
    expect(screen.getByRole('heading', { name: 'Scene' })).toHaveFocus()
  })
})

test('a selection made on the canvas does not take the focus', () => {
  function Outside() {
    const { dispatch } = usePreflight()
    return (
      <button onClick={() => dispatch({ type: 'select', selection: { kind: 'wall', id: 'w_s' } })}>
        pick
      </button>
    )
  }
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={smallFlat}>
      <Outside />
      <Inspector />
    </PreflightProvider>,
  )
  return user.click(screen.getByRole('button', { name: 'pick' })).then(() => {
    expect(screen.getByRole('heading', { name: 'Wall' })).not.toHaveFocus()
  })
})
