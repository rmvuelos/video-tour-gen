import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { Inspector } from './Inspector'

type Pick = { kind: 'wall' | 'opening' | 'room'; id: string } | null
const level = smallFlat.levels[0]!
const south = level.walls[0]!
const door = south.openings[0]!
const bath = level.rooms.find((r) => r.name === 'Baño')!

function Probe({ pick }: { pick: Pick }) {
  const { state, dispatch } = usePreflight()
  return (
    <>
      <button onClick={() => dispatch({ type: 'select', selection: pick })}>pick</button>
      <button onClick={() => dispatch({ type: 'undo' })}>undo</button>
      <output data-testid="scene">{JSON.stringify(state.scene.levels[0])}</output>
      <output data-testid="history">{state.past.length}</output>
    </>
  )
}
const levelNow = () => JSON.parse(screen.getByTestId('scene').textContent!) as typeof level

async function setup(pick: Pick, onAnnounce = vi.fn(), scene: Scene = smallFlat) {
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <Probe pick={pick} />
      <Inspector onAnnounce={onAnnounce} />
    </PreflightProvider>,
  )
  if (pick) await user.click(screen.getByRole('button', { name: 'pick' }))
  return { user, onAnnounce }
}
async function type(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
  const input = screen.getByLabelText(label)
  await user.clear(input)
  await user.type(input, text)
  return input
}

describe('wall height of the level', () => {
  test('is a field with the unit, and Enter saves it as the person confirmed', async () => {
    const { user } = await setup(null)
    expect(screen.getByLabelText('Wall height (m)')).toHaveValue('2.50')
    await type(user, 'Wall height (m)', '2.7{Enter}')
    expect(levelNow()).toMatchObject({ heightM: 2.7, heightProv: { source: 'user' } })
    expect(screen.getByLabelText('Wall height (m)')).toHaveValue('2.70')
  })

  test('refuses a value out of range and keeps the scene', async () => {
    const { user } = await setup(null)
    await type(user, 'Wall height (m)', '1.5')
    await user.tab()
    expect(screen.getByRole('alert')).toHaveTextContent('Between 2 and 5 m')
    expect(screen.getByLabelText('Wall height (m)')).toBeInvalid()
    expect(levelNow().heightM).toBe(2.5)
  })

  test('refuses what is not a number', async () => {
    const { user } = await setup(null)
    await type(user, 'Wall height (m)', 'tall{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a number')
  })

  test('Esc brings the old value back and one edit is one history step', async () => {
    const { user } = await setup(null)
    const input = await type(user, 'Wall height (m)', '3')
    await user.keyboard('{Escape}')
    expect(input).toHaveValue('2.50')
    await type(user, 'Wall height (m)', '3{Enter}')
    expect(screen.getByTestId('history')).toHaveTextContent('1')
    await user.click(screen.getByRole('button', { name: 'undo' }))
    expect(screen.getByLabelText('Wall height (m)')).toHaveValue('2.50')
  })

  test('a value that changes nothing does not touch the scene', async () => {
    const { user } = await setup(null)
    await type(user, 'Wall height (m)', '2.5{Enter}')
    expect(screen.getByTestId('history')).toHaveTextContent('0')
  })
})

describe('a wall', () => {
  const wall = { kind: 'wall', id: south.id } as const

  test('shows its numbers in metres, without a height when it follows the level', async () => {
    await setup(wall)
    expect(screen.getByRole('heading', { name: 'Wall' })).toBeInTheDocument()
    expect(screen.getByLabelText('Length (m)')).toHaveValue('8.00')
    expect(screen.getByLabelText('Thickness (m)')).toHaveValue('0.20')
    expect(screen.getByLabelText('Start x (m)')).toHaveValue('0.00')
    expect(screen.getByLabelText('End x (m)')).toHaveValue('8.00')
    expect(screen.queryByLabelText('Height (m)')).toBeNull()
    expect(screen.getByText('Source')).toBeInTheDocument()
  })

  test('shows the height only when it differs from the level', async () => {
    const tall: Scene = {
      ...smallFlat,
      levels: [{ ...level, walls: [{ ...south, heightM: 3 }, ...level.walls.slice(1)] }],
    }
    await setup(wall, vi.fn(), tall)
    expect(screen.getByLabelText('Height (m)')).toHaveValue('3.00')
  })

  test('the length moves the end along the wall', async () => {
    const { user } = await setup(wall)
    await type(user, 'Length (m)', '6{Enter}')
    const moved = levelNow().walls[0]!
    expect(moved.b).toEqual([6, 0])
    expect(moved.prov).toEqual({ source: 'user' })
  })

  test('the thickness and the coordinates change their part', async () => {
    const { user } = await setup(wall)
    await type(user, 'Thickness (m)', '0,3{Enter}')
    await type(user, 'End y (m)', '1.5{Enter}')
    await type(user, 'Start x (m)', '-1{Enter}')
    expect(levelNow().walls[0]).toMatchObject({ thicknessM: 0.3, a: [-1, 0], b: [8, 1.5] })
  })

  test('says why a value is refused', async () => {
    const { user } = await setup(wall)
    await type(user, 'Thickness (m)', '2{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Between 0.05 and 1 m')
    await user.keyboard('{Escape}')
    await type(user, 'Length (m)', '1{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('opening')
    expect(levelNow().walls[0]).toMatchObject({ thicknessM: 0.2, b: [8, 0] })
  })

  test('a refused value keeps the focus on the field and says the problem again', async () => {
    const { user } = await setup(wall)
    await type(user, 'Thickness (m)', '2{Enter}')
    const first = screen.getByRole('alert')
    expect(screen.getByLabelText('Thickness (m)')).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Between 0.05 and 1 m')
    expect(screen.getByRole('alert')).not.toBe(first)
  })

  test('Delete removes it, says so and leaves the focus on the heading', async () => {
    const { user, onAnnounce } = await setup(wall)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(levelNow().walls.map((w) => w.id)).not.toContain(south.id)
    expect(onAnnounce).toHaveBeenCalledWith('Wall and 1 opening deleted')
    expect(screen.getByRole('heading', { name: 'Scene' })).toHaveFocus()
  })
})

describe('an opening', () => {
  const opening = { kind: 'opening', id: door.id } as const

  test('has type, size, sill and distance, in metres', async () => {
    await setup(opening)
    expect(screen.getByRole('heading', { name: 'Door' })).toBeInTheDocument()
    expect(screen.getByLabelText('Type')).toHaveValue('door')
    expect(screen.getByLabelText('Width (m)')).toHaveValue('0.90')
    expect(screen.getByLabelText('Height (m)')).toHaveValue('2.10')
    expect(screen.getByLabelText('Sill (m)')).toHaveValue('0.00')
    expect(screen.getByLabelText('Distance from wall start (m)')).toHaveValue('2.00')
  })

  test('edits each value and the type', async () => {
    const { user } = await setup(opening)
    await type(user, 'Width (m)', '1{Enter}')
    await type(user, 'Distance from wall start (m)', '3{Enter}')
    await user.selectOptions(screen.getByLabelText('Type'), 'window')
    await type(user, 'Sill (m)', '0.2{Enter}')
    await type(user, 'Height (m)', '1.5{Enter}')
    expect(levelNow().walls[0]!.openings[0]).toMatchObject({
      widthM: 1,
      offsetM: 3,
      type: 'window',
      sillM: 0.2,
      heightM: 1.5,
      prov: { source: 'user' },
    })
  })

  test('refuses an opening that would leave the wall or be taller than it', async () => {
    const { user } = await setup(opening)
    await type(user, 'Distance from wall start (m)', '0.1{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('leave the wall')
    await user.keyboard('{Escape}')
    await type(user, 'Sill (m)', '1{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('taller')
    expect(levelNow().walls[0]!.openings[0]).toMatchObject({ offsetM: 2, sillM: 0 })
  })

  test('Delete announces the opening', async () => {
    const { user, onAnnounce } = await setup(opening)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onAnnounce).toHaveBeenCalledWith('Opening deleted')
  })
})

describe('a room', () => {
  const room = { kind: 'room', id: bath.id } as const

  test('has name, type and floor material', async () => {
    await setup(room)
    expect(screen.getByLabelText('Name')).toHaveValue('Baño')
    expect(screen.getByLabelText('Type')).toHaveValue('bathroom')
    expect(screen.getByLabelText('Floor material')).toHaveDisplayValue('Baldosa')
    expect(screen.getByText('Area')).toBeInTheDocument()
  })

  test('renames, retypes and changes the floor, confirming each', async () => {
    const { user } = await setup(room)
    await type(user, 'Name', 'Aseo{Enter}')
    await user.selectOptions(screen.getByLabelText('Type'), 'storage')
    await user.selectOptions(screen.getByLabelText('Floor material'), 'Madera')
    const edited = levelNow().rooms.find((r) => r.id === bath.id)!
    expect(edited).toMatchObject({ name: 'Aseo', type: 'storage', labelProv: { source: 'user' } })
    expect(edited.floorMaterialId).toBe(smallFlat.materials.find((m) => m.name === 'Madera')!.id)
  })

  test('the corners of the room are numbers too', async () => {
    const { user } = await setup(room)
    const first = bath.polygon[0]!
    expect(screen.getByLabelText('Corner 1 x (m)')).toHaveValue(first[0].toFixed(2))
    await type(user, 'Corner 1 x (m)', String(first[0] - 0.1) + '{Enter}')
    expect(levelNow().rooms.find((r) => r.id === bath.id)!.polygon[0]).toEqual([
      Math.round((first[0] - 0.1) * 1000) / 1000,
      first[1],
    ])
  })

  test('a corner out of the plane is refused and the outline stays', async () => {
    const { user } = await setup(room)
    await type(user, 'Corner 1 x (m)', '1500{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Within 1000 m of the origin')
    expect(levelNow().rooms.find((r) => r.id === bath.id)!.polygon).toEqual(bath.polygon)
  })

  test('stops typing at 60 characters', async () => {
    await setup(room)
    expect(screen.getByLabelText('Name')).toHaveAttribute('maxlength', '60')
  })

  test('Delete announces the room', async () => {
    const { user, onAnnounce } = await setup(room)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onAnnounce).toHaveBeenCalledWith(expect.stringMatching(/^Room deleted/))
  })
})

describe('the actions bar', () => {
  test('sits in a footer outside the scrolling fields, so nothing can run under it', async () => {
    await setup({ kind: 'opening', id: door.id })
    const fields = document.querySelector('[data-inspector-fields]')!
    const back = screen.getByRole('button', { name: 'Back to scene' })
    expect(fields).toContainElement(screen.getByLabelText('Sill (m)'))
    expect(fields).not.toContainElement(back)
    expect(back.closest('[data-inspector-footer]')).toContainElement(
      screen.getByRole('button', { name: 'Delete' }),
    )
  })
})
