import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { Inspector } from './Inspector'

const south = smallFlat.levels[0]!.walls[0]!
const east = smallFlat.levels[0]!.walls[1]!

function Probe() {
  const { state, dispatch } = usePreflight()
  return (
    <>
      <output data-testid="start">{JSON.stringify(state.scene.tour.start)}</output>
      <output data-testid="walls">{JSON.stringify(state.scene.levels[0]!.walls)}</output>
      <button
        onClick={() => dispatch({ type: 'select', selection: { kind: 'wall', id: south.id } })}
      >
        pick south
      </button>
      <button
        onClick={() => dispatch({ type: 'select', selection: { kind: 'wall', id: east.id } })}
      >
        pick east
      </button>
    </>
  )
}
const start = () => JSON.parse(screen.getByTestId('start').textContent!) as Scene['tour']['start']
const walls = () =>
  JSON.parse(screen.getByTestId('walls').textContent!) as Scene['levels'][0]['walls']

async function setup(scene: Scene = smallFlat) {
  const onAnnounce = vi.fn()
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <Inspector onAnnounce={onAnnounce} />
      <Probe />
    </PreflightProvider>,
  )
  return { user, onAnnounce }
}
async function type(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
  await user.clear(screen.getByLabelText(label))
  await user.type(screen.getByLabelText(label), text)
}
async function pickStart(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText('All elements', { selector: 'summary *' }))
  await user.click(
    within(screen.getByRole('list', { name: 'All elements' })).getByRole('button', {
      name: 'Tour start',
    }),
  )
}

describe('the tour start', () => {
  test('is a button in the list of elements, and its fields appear', async () => {
    const { user } = await setup()
    await pickStart(user)
    expect(screen.getByRole('heading', { name: 'Tour start' })).toBeInTheDocument()
    expect(screen.getByLabelText('X (m)')).toHaveValue(smallFlat.tour.start.position[0].toFixed(2))
    expect(screen.getByLabelText('Y (m)')).toBeInTheDocument()
    expect(screen.getByLabelText('Direction (°)')).toBeInTheDocument()
    expect(screen.getByText('Eye height')).toBeInTheDocument()
  })

  test('moves and turns with numbers, and confirms it', async () => {
    const { user } = await setup()
    await pickStart(user)
    await type(user, 'X (m)', '3{Enter}')
    await type(user, 'Y (m)', '2{Enter}')
    await type(user, 'Direction (°)', '90{Enter}')
    expect(start()).toMatchObject({ position: [3, 2], yawDeg: 90, prov: { source: 'user' } })
  })

  test('refuses a place outside every room and a direction out of 0 to 360', async () => {
    const { user } = await setup()
    await pickStart(user)
    await type(user, 'X (m)', '30{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('The tour must start inside a room')
    await user.keyboard('{Escape}')
    await type(user, 'Direction (°)', '360{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Between 0 and 359.9')
    expect(start()).toEqual(smallFlat.tour.start)
  })
})

describe('Edit tour start from the scene', () => {
  test('a button on the scene selects it and moves the focus to its heading', async () => {
    const { user } = await setup()
    await user.click(screen.getByRole('button', { name: 'Edit tour start' }))
    expect(screen.getByRole('heading', { name: 'Tour start' })).toHaveFocus()
  })

  test('the direction says which way is which', async () => {
    const { user } = await setup()
    await pickStart(user)
    expect(screen.getByLabelText('Direction (°)')).toHaveAccessibleDescription(
      '0° looks right, counter-clockwise',
    )
  })
})

describe('Add door and Add window on the selected wall', () => {
  test('put one in the free place nearest to the middle, select it and say so', async () => {
    const { user, onAnnounce } = await setup()
    await user.click(screen.getByRole('button', { name: 'pick east' }))
    await user.click(screen.getByRole('button', { name: 'Add window' }))
    const added = walls()[1]!.openings.find((o) => o.prov.source === 'user')!
    expect(added).toMatchObject({ type: 'window', widthM: 1.2, sillM: 0.9, offsetM: 2 })
    expect(onAnnounce).toHaveBeenCalledWith('Window added')
    expect(screen.getByRole('heading', { name: 'Window' })).toHaveFocus()
  })

  test('a door on a wall that already has one goes beside it', async () => {
    const { user } = await setup()
    await user.click(screen.getByRole('button', { name: 'pick south' }))
    await user.click(screen.getByRole('button', { name: 'Add door' }))
    expect(walls()[0]!.openings).toHaveLength(2)
  })

  test('say so when the wall has no room', async () => {
    const tiny: Scene = {
      ...smallFlat,
      levels: [
        {
          ...smallFlat.levels[0]!,
          walls: [{ ...south, b: [0.5, 0], openings: [] }, ...smallFlat.levels[0]!.walls.slice(1)],
        },
      ],
    }
    const { user } = await setup(tiny)
    await user.click(screen.getByRole('button', { name: 'pick south' }))
    await user.click(screen.getByRole('button', { name: 'Add door' }))
    expect(screen.getByRole('alert')).toHaveTextContent('No room for a door on this wall')
    expect(walls()[0]!.openings).toHaveLength(0)
  })
})
