import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { reviewItems } from '../../lib/preflight/approval'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { cleanFlat, smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'
import { Inspector } from './Inspector'

function Probe() {
  const { state, dispatch } = usePreflight()
  const bed = state.scene.levels[0]!.rooms.find((r) => r.id === 'r_bed')!
  return (
    <>
      <output data-testid="past">{state.past.length}</output>
      <output data-testid="pending">{reviewItems(state.scene).length}</output>
      <output data-testid="label-prov">{bed.labelProv.source}</output>
      <button onClick={() => dispatch({ type: 'undo' })}>probe undo</button>
    </>
  )
}

function setup(scene: Scene = smallFlat) {
  const onAnnounce = vi.fn<(text: string) => void>()
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <Inspector onAnnounce={onAnnounce} />
      <Probe />
    </PreflightProvider>,
  )
  return { user, onAnnounce }
}
const summary = () => screen.getByText('To review', { selector: 'summary *' }).closest('summary')!
const openList = (user: ReturnType<typeof userEvent.setup>) => user.click(summary())
const list = () => screen.getByRole('list', { name: 'To review' })
const confirm = (name: string) => screen.getByRole('button', { name: `Confirm ${name}` })
const past = () => screen.getByTestId('past').textContent

describe('the To review list', () => {
  test('gives every pending item a Confirm and a Show', async () => {
    const { user } = setup()
    await openList(user)
    const rows = within(list()).getAllByRole('listitem')
    expect(rows).toHaveLength(4)
    for (const row of rows) {
      expect(within(row).getByRole('button', { name: /^Confirm / })).toBeVisible()
      expect(within(row).getByRole('button', { name: /^Show / })).toBeVisible()
    }
  })

  test("Confirm makes the datum the user's, as one step, and the count goes down", async () => {
    const { user } = setup()
    await openList(user)
    expect(screen.getByTestId('label-prov')).toHaveTextContent('estimated')
    await user.click(confirm('Name of room Dormitorio'))
    expect(screen.getByTestId('label-prov')).toHaveTextContent('user')
    expect(past()).toBe('1')
    expect(summary()).toHaveTextContent('3')
    expect(within(list()).queryByText('Name of room Dormitorio')).toBeNull()
  })

  test('says what was confirmed and how many are left, and says it again for the next one', async () => {
    const { user, onAnnounce } = setup()
    await openList(user)
    await user.click(confirm('Name of room Dormitorio'))
    expect(onAnnounce).toHaveBeenLastCalledWith(
      'Confirmed: Name of room Dormitorio. 3 items left to review.',
    )
    await user.click(confirm('Window on wall 3'))
    expect(onAnnounce).toHaveBeenLastCalledWith(
      'Confirmed: Window on wall 3. 2 items left to review.',
    )
    await user.click(confirm('Position of photo 1'))
    expect(onAnnounce).toHaveBeenLastCalledWith(
      'Confirmed: Position of photo 1. 1 item left to review.',
    )
    await user.click(confirm('Room of photo 3'))
    expect(onAnnounce).toHaveBeenLastCalledWith(
      'Confirmed: Room of photo 3. Nothing left to review.',
    )
  })

  test('the focus goes to the next row, to the one before for the last, and to the heading when empty', async () => {
    const { user } = setup()
    await openList(user)
    await user.click(confirm('Window on wall 3')) // the first: the next one takes its place
    expect(confirm('Name of room Dormitorio')).toHaveFocus()
    await user.click(confirm('Room of photo 3')) // the last: the one before it
    expect(confirm('Position of photo 1')).toHaveFocus()
    await user.click(confirm('Position of photo 1'))
    expect(confirm('Name of room Dormitorio')).toHaveFocus()
    await user.click(confirm('Name of room Dormitorio'))
    expect(summary()).toHaveFocus()
    expect(screen.getByText('Nothing to review.')).toBeVisible()
  })

  test('Show is a button like Confirm, not an underlined link', async () => {
    const { user } = setup()
    await openList(user)
    const show = screen.getAllByRole('button', { name: /^Show / })[0]!
    expect(show).not.toHaveClass('underline')
    expect(show).toHaveClass('border-2')
  })

  test('the focus is not taken again by an edit that comes after the confirmation', async () => {
    const { user } = setup()
    await openList(user)
    await user.click(confirm('Window on wall 3'))
    confirm('Name of room Dormitorio').blur()
    await user.click(screen.getByRole('button', { name: 'probe undo' }))
    await user.click(screen.getByRole('button', { name: 'probe undo' }))
    expect(confirm('Name of room Dormitorio')).not.toHaveFocus()
  })

  test('undoing the confirmation brings the item back', async () => {
    const { user } = setup()
    await openList(user)
    await user.click(confirm('Window on wall 3'))
    await user.click(screen.getByRole('button', { name: 'probe undo' }))
    expect(screen.getByTestId('pending')).toHaveTextContent('4')
    expect(confirm('Window on wall 3')).toBeVisible()
  })

  test('Show still selects the item', async () => {
    const { user } = setup()
    await openList(user)
    await user.click(screen.getByRole('button', { name: 'Show Name of room Dormitorio' }))
    expect(screen.getByRole('heading', { name: 'Room' })).toBeVisible()
  })
})

describe('confirming from the panel of the selection', () => {
  async function selectBedroom() {
    const made = setup()
    await openList(made.user)
    await made.user.click(screen.getByRole('button', { name: 'Show Name of room Dormitorio' }))
    return made
  }

  test('offers Confirm in the footer when the element has something pending', async () => {
    await selectBedroom()
    const footer = document.querySelector<HTMLElement>('[data-inspector-footer]')!
    expect(within(footer).getByRole('button', { name: 'Confirm Room' })).toBeVisible()
  })

  test('confirms it as one step, says so, and the focus goes to the heading', async () => {
    const { user, onAnnounce } = await selectBedroom()
    await user.click(screen.getByRole('button', { name: 'Confirm Room' }))
    expect(screen.getByTestId('label-prov')).toHaveTextContent('user')
    expect(past()).toBe('1')
    expect(onAnnounce).toHaveBeenLastCalledWith('Confirmed: Room.')
    expect(screen.queryByRole('button', { name: 'Confirm Room' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Room' })).toHaveFocus()
  })

  test('is not offered for an element that nothing is pending on', async () => {
    const { user } = setup(cleanFlat)
    await user.click(screen.getByRole('button', { name: 'Edit tour start' }))
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
  })
})
