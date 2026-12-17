import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { photosSummary } from '../../lib/preflight/inspector-data'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { asThumbUrl, type ThumbUrl } from '../../lib/preflight/thumb-url'
import { Inspector } from './Inspector'

const [P1, P2, P3] = smallFlat.photos.map((p) => p.fileId) as [string, string, string]
const THUMBS = {
  [P1]: asThumbUrl('/derived/p1.jpg'),
  [P2]: asThumbUrl('/derived/p2.jpg'),
  [P3]: asThumbUrl('/derived/p3.jpg'),
}

function Probe() {
  const { state, dispatch } = usePreflight()
  const photo = state.scene.photos[2]!
  return (
    <>
      <output data-testid="past">{state.past.length}</output>
      <output data-testid="photo3">{JSON.stringify([photo?.roomId, photo?.assignmentProv])}</output>
      <button onClick={() => dispatch({ type: 'undo' })}>probe undo</button>
      <button onClick={() => dispatch({ type: 'deleteRoom', id: 'r_bath' })}>
        probe delete bath
      </button>
    </>
  )
}

function setup(scene: Scene = smallFlat, thumbs: Record<string, ThumbUrl> | undefined = THUMBS) {
  const onAnnounce = vi.fn<(text: string) => void>()
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <Inspector onAnnounce={onAnnounce} {...(thumbs ? { photoThumbs: thumbs } : {})} />
      <Probe />
    </PreflightProvider>,
  )
  return { user, onAnnounce }
}
const summary = () => screen.getByText('Photos', { selector: 'summary *' }).closest('summary')!
const openList = (user: ReturnType<typeof userEvent.setup>) => user.click(summary())
const roomOf = (n: number) => screen.getByLabelText(`Room of photo ${n}`) as HTMLSelectElement
const past = () => screen.getByTestId('past').textContent

describe('the Photos row', () => {
  test('says how many are assigned and unfolds into the photos', async () => {
    const { user } = setup()
    expect(summary()).toHaveTextContent('3 / 3 assigned')
    await openList(user)
    expect(
      within(screen.getByRole('list', { name: 'Photos' })).getAllByRole('listitem'),
    ).toHaveLength(3)
  })

  test('each photo has its thumbnail and a select with the room it is in', async () => {
    const { user } = setup()
    await openList(user)
    const items = within(screen.getByRole('list', { name: 'Photos' })).getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('img')?.getAttribute('src'))).toEqual([
      '/derived/p1.jpg',
      '/derived/p2.jpg',
      '/derived/p3.jpg',
    ])
    expect(roomOf(1)).toHaveDisplayValue('Salón-cocina')
    expect(roomOf(2)).toHaveDisplayValue('Dormitorio')
    expect(roomOf(3)).toHaveDisplayValue('Baño')
  })

  test('the select offers No room first and then every room', async () => {
    const { user } = setup()
    await openList(user)
    expect(
      within(roomOf(1))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['No room', 'Salón-cocina', 'Dormitorio', 'Baño'])
  })

  test('rooms with the same name, or none, can still be told apart', async () => {
    const level = smallFlat.levels[0]!
    const rooms = level.rooms.map((r, i) => ({ ...r, name: i === 2 ? '' : 'Cuarto' }))
    const { user } = setup({ ...smallFlat, levels: [{ ...level, rooms }] })
    await openList(user)
    const names = within(roomOf(1))
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toContain('Room 3')
  })

  test('without a thumbnail it shows the file icon, never a broken image', async () => {
    const { user } = setup(smallFlat, {})
    await openList(user)
    expect(screen.queryByRole('img')).toBeNull()
    expect(document.querySelectorAll('[data-icon]').length).toBeGreaterThan(0)
  })

  test('with no photos there is a line saying so', async () => {
    const { user } = setup({ ...smallFlat, photos: [] })
    await openList(user)
    expect(summary()).toHaveTextContent('0 / 0 assigned')
    expect(screen.getByText('No photos yet.')).toBeVisible()
  })
})

describe('assigning by hand', () => {
  test("a change is one step: the photo is the user's and the count follows", async () => {
    const { user } = setup()
    await openList(user)
    await user.selectOptions(roomOf(3), 'No room')
    expect(JSON.parse(screen.getByTestId('photo3').textContent!)).toEqual([
      null,
      { source: 'user' },
    ])
    expect(past()).toBe('1')
    expect(summary()).toHaveTextContent('2 / 3 assigned')
  })

  test('says what happened and how many are assigned, and the select keeps the focus', async () => {
    const { user, onAnnounce } = setup()
    await openList(user)
    await user.selectOptions(roomOf(3), 'No room')
    expect(onAnnounce).toHaveBeenLastCalledWith('Photo 3 has no room. 2 / 3 photos assigned.')
    expect(roomOf(3)).toHaveFocus()
    await user.selectOptions(roomOf(3), 'Dormitorio')
    expect(onAnnounce).toHaveBeenLastCalledWith(
      'Photo 3 is in Dormitorio. Confirmed by you. 3 / 3 photos assigned.',
    )
    expect(roomOf(3)).toHaveFocus()
    expect(past()).toBe('2')
  })

  test('the source is read with the select, and says Not assigned with no room', async () => {
    const { user } = setup()
    await openList(user)
    expect(roomOf(1)).toHaveAccessibleDescription('Estimated, 91 % sure')
    await user.selectOptions(roomOf(3), 'No room')
    expect(roomOf(3)).toHaveAccessibleDescription('Not assigned')
    expect(JSON.parse(screen.getByTestId('photo3').textContent!)[1]).toEqual({ source: 'user' })
  })

  test('undo gives the room back', async () => {
    const { user } = setup()
    await openList(user)
    await user.selectOptions(roomOf(3), 'No room')
    await user.click(screen.getByRole('button', { name: 'probe undo' }))
    expect(roomOf(3)).toHaveDisplayValue('Baño')
  })

  test('says where each assignment comes from', async () => {
    const { user } = setup()
    await openList(user)
    const items = within(screen.getByRole('list', { name: 'Photos' })).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Estimated, 91 % sure')
    expect(items[1]).toHaveTextContent('Confirmed by you')
    await user.selectOptions(roomOf(1), 'Baño')
    expect(items[0]).toHaveTextContent('Confirmed by you')
  })
})

describe('deleting a room', () => {
  test('frees its photos, the count is right, and undo puts them back', async () => {
    const { user } = setup()
    await openList(user)
    await user.click(screen.getByRole('button', { name: 'probe delete bath' }))
    expect(roomOf(3)).toHaveDisplayValue('No room')
    expect(summary()).toHaveTextContent('2 / 3 assigned')
    expect(photosSummary(smallFlat)).toEqual({ assigned: 3, total: 3 })
    expect(JSON.parse(screen.getByTestId('photo3').textContent!)).toEqual([
      null,
      { source: 'default' },
    ])
    await user.click(screen.getByRole('button', { name: 'probe undo' }))
    expect(roomOf(3)).toHaveDisplayValue('Baño')
    expect(summary()).toHaveTextContent('3 / 3 assigned')
  })
})
