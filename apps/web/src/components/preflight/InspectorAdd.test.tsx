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
    expect(screen.getAllByRole('alert')).toHaveLength(1) // one summary, not one per field
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter a number in From x, From y, To x, To y',
    )
    expect(screen.getByLabelText('From x (m)')).toHaveFocus()
    expect(screen.getByLabelText('To y (m)')).toHaveAttribute('aria-invalid', 'true')
    await fill(user, { 'From x (m)': '0', 'From y (m)': '0', 'To x (m)': '0.01', 'To y (m)': '0' })
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(screen.getByRole('alert')).toHaveTextContent('At least 0.05 m long')
    expect(walls()).toHaveLength(0)
  })
})

describe('Add wall, limits', () => {
  test('refuses a corner out of the plane with the range, and focuses the field', async () => {
    const { user } = await setup(emptyScene, 'Add wall')
    await fill(user, { 'From x (m)': '0', 'From y (m)': '0', 'To x (m)': '1500', 'To y (m)': '0' })
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Within 1000 m of the origin')
    expect(screen.getByLabelText('From x (m)')).toHaveFocus()
    expect(walls()).toHaveLength(0)
  })

  test('only the field that is wrong is flagged and focused', async () => {
    const { user } = await setup(emptyScene, 'Add wall')
    await fill(user, { 'From x (m)': '0', 'From y (m)': '0', 'To x (m)': '3', 'To y (m)': 'x' })
    await user.click(screen.getByRole('button', { name: 'Add wall' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a number in To y')
    expect(screen.getByLabelText('To y (m)')).toHaveFocus()
    expect(screen.getByLabelText('To x (m)')).not.toHaveAttribute('aria-invalid')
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

  test('does not offer a space under 0.5 m2', async () => {
    const tiny: Scene = {
      ...emptyScene,
      levels: [
        {
          ...emptyScene.levels[0]!,
          walls: (
            [
              [
                [10, 10],
                [10.4, 10],
              ],
              [
                [10.4, 10],
                [10.4, 10.4],
              ],
              [
                [10.4, 10.4],
                [10, 10.4],
              ],
              [
                [10, 10.4],
                [10, 10],
              ],
            ] as [[number, number], [number, number]][]
          ).map(([a, b], i) => ({
            ...smallFlat.levels[0]!.walls[0]!,
            id: `t${i}`,
            a,
            b,
            openings: [],
          })),
        },
      ],
    }
    await setup(tiny, 'Add room')
    expect(screen.queryByRole('list', { name: 'Closed spaces' })).toBeNull()
  })

  test('says so when every loop already is a room', async () => {
    await setup(smallFlat, 'Add room')
    expect(screen.getByText('Every closed space of walls already is a room.')).toBeInTheDocument()
  })
})

describe('Add room by corners', () => {
  const corners = (list: [string, string][]) =>
    Object.fromEntries(
      list.flatMap(([x, y], i) => [
        [`Corner ${i + 1} x (m)`, x],
        [`Corner ${i + 1} y (m)`, y],
      ]),
    )
  const square: [string, string][] = [
    ['20', '20'],
    ['22', '20'],
    ['22', '22'],
    ['20', '22'],
  ]

  test('starts with three corners; add and remove change the list, never below three', async () => {
    const { user } = await setup(emptyScene, 'Add room')
    expect(screen.getAllByLabelText(/^Corner \d x/)).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: 'Add corner' }))
    expect(screen.getAllByLabelText(/^Corner \d x/)).toHaveLength(4)
    await user.click(screen.getByRole('button', { name: 'Remove corner 4' }))
    expect(screen.getAllByLabelText(/^Corner \d x/)).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Remove corner 3' })).toBeDisabled()
  })

  test('makes the room from the corners, selects it and says its area', async () => {
    const { user, onAnnounce } = await setup(emptyScene, 'Add room')
    await user.click(screen.getByRole('button', { name: 'Add corner' }))
    await fill(user, corners(square))
    await user.click(screen.getByRole('button', { name: 'Add room from corners' }))
    expect(rooms()).toHaveLength(1)
    expect(rooms()[0]!.polygon).toEqual([
      [20, 20],
      [22, 20],
      [22, 22],
      [20, 22],
    ])
    expect(onAnnounce).toHaveBeenCalledWith('Room added, 4.0 m²')
    expect(screen.getByRole('heading', { name: 'Room' })).toHaveFocus()
  })

  test('one summary for bad numbers, with the focus on the first', async () => {
    const { user } = await setup(emptyScene, 'Add room')
    await fill(
      user,
      corners([
        ['0', '0'],
        ['a', '0'],
        ['2', 'b'],
      ]),
    )
    await user.click(screen.getByRole('button', { name: 'Add room from corners' }))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a number in Corner 2 x, Corner 3 y')
    expect(screen.getByLabelText('Corner 2 x (m)')).toHaveFocus()
  })

  test('says what is wrong with the outline and focuses the first corner', async () => {
    const { user } = await setup(emptyScene, 'Add room')
    await fill(
      user,
      corners([
        ['0', '0'],
        ['1', '0'],
        ['2', '0'],
      ]),
    )
    await user.click(screen.getByRole('button', { name: 'Add room from corners' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Too small: a room needs at least 0.5 m²')
    expect(screen.getByLabelText('Corner 1 x (m)')).toHaveFocus()
    expect(rooms()).toHaveLength(0)
  })
})
