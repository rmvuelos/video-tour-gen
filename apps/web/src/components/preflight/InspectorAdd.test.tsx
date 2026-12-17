import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { emptyScene, smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { Inspector } from './Inspector'

const bare: Scene = {
  ...smallFlat,
  levels: [{ ...smallFlat.levels[0]!, rooms: [] }],
  photos: [],
}

function Probe() {
  const { state } = usePreflight()
  const level = state.scene.levels[0]!
  return (
    <>
      <output data-testid="walls">{JSON.stringify(level.walls)}</output>
      <output data-testid="rooms">{JSON.stringify(level.rooms)}</output>
    </>
  )
}
const walls = () =>
  JSON.parse(screen.getByTestId('walls').textContent!) as Scene['levels'][0]['walls']
const rooms = () =>
  JSON.parse(screen.getByTestId('rooms').textContent!) as Scene['levels'][0]['rooms']

async function setup(scene: Scene, summary: string) {
  const onAnnounce = vi.fn()
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <Inspector onAnnounce={onAnnounce} />
      <Probe />
    </PreflightProvider>,
  )
  await user.click(screen.getByText(summary, { selector: 'summary *' }))
  return { user, onAnnounce }
}
async function fill(user: ReturnType<typeof userEvent.setup>, values: Record<string, string>) {
  for (const [label, text] of Object.entries(values)) {
    await user.clear(screen.getByLabelText(label))
    await user.type(screen.getByLabelText(label), text)
  }
}

describe('Add wall', () => {
  test('makes a wall from numbers, selects it and says so', async () => {
    const { user, onAnnounce } = await setup(emptyScene, 'Add wall')
    await fill(user, { 'From x (m)': '1', 'From y (m)': '1', 'To x (m)': '5', 'To y (m)': '1' })
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(walls()).toHaveLength(1)
    expect(walls()[0]).toMatchObject({
      a: [1, 1],
      b: [5, 1],
      thicknessM: 0.2,
      prov: { source: 'user' },
    })
    expect(onAnnounce).toHaveBeenCalledWith('Wall added, 4.00 m')
    expect(screen.getByRole('heading', { name: 'Wall' })).toHaveFocus()
  })

  test('takes the interior thickness inside the flat, and commas', async () => {
    const { user } = await setup(smallFlat, 'Add wall')
    await fill(user, { 'From x (m)': '2,5', 'From y (m)': '1', 'To x (m)': '2,5', 'To y (m)': '3' })
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(walls().at(-1)).toMatchObject({ a: [2.5, 1], b: [2.5, 3], thicknessM: 0.1 })
  })

  test('says what is wrong and adds nothing', async () => {
    const { user } = await setup(emptyScene, 'Add wall')
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Enter a number')
    await fill(user, { 'From x (m)': '0', 'From y (m)': '0', 'To x (m)': '0.01', 'To y (m)': '0' })
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(screen.getByRole('alert')).toHaveTextContent('At least 0.05 m long')
    expect(walls()).toHaveLength(0)
  })
})

describe('Add room', () => {
  test('lists the closed spaces without a room and makes the one chosen', async () => {
    const { user, onAnnounce } = await setup(bare, 'Add room')
    const list = screen.getByRole('list', { name: 'Closed spaces' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    await user.click(within(list).getByRole('button', { name: 'Add room, 20.0 m²' }))
    expect(rooms()).toHaveLength(1)
    expect(onAnnounce).toHaveBeenCalledWith('Room added, 20.0 m²')
    expect(screen.getByRole('heading', { name: 'Room' })).toHaveFocus()
  })

  test('says so when every loop already is a room', async () => {
    await setup(smallFlat, 'Add room')
    expect(screen.getByText('Every closed space of walls already is a room.')).toBeInTheDocument()
  })
})
