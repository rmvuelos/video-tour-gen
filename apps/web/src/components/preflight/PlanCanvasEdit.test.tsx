import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { mToPx } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { PlanCanvas } from './PlanCanvas'

const RECT = { left: 100, top: 50, width: 1000, height: 500 }
const level = smallFlat.levels[0]!
const [south, east] = level.walls as [(typeof level.walls)[0], (typeof level.walls)[0]]
const door = south.openings[0]!
const CAL = smallFlat.plan!.calibration

function Probe() {
  const { state, dispatch } = usePreflight()
  return (
    <>
      <output data-testid="walls">{JSON.stringify(state.scene.levels[0]!.walls)}</output>
      <output data-testid="selection">{JSON.stringify(state.selection)}</output>
      <output data-testid="past">{state.past.length}</output>
      <output data-testid="gesture">{String(state.gesture !== null)}</output>
      <button
        onClick={() => dispatch({ type: 'select', selection: { kind: 'wall', id: east!.id } })}
      >
        select east
      </button>
      <button
        onClick={() => dispatch({ type: 'select', selection: { kind: 'wall', id: south!.id } })}
      >
        select south
      </button>
      <button
        onClick={() => dispatch({ type: 'select', selection: { kind: 'opening', id: door.id } })}
      >
        select door
      </button>
      <button onClick={() => dispatch({ type: 'select', selection: { kind: 'photo', id: 'x' } })}>
        select photo
      </button>
    </>
  )
}
const walls = () => JSON.parse(screen.getByTestId('walls').textContent!) as typeof level.walls
const past = () => Number(screen.getByTestId('past').textContent)

let onAnnounce: Mock<(text: string) => void>
let app: HTMLElement
let user: ReturnType<typeof userEvent.setup>
beforeEach(() => {
  onAnnounce = vi.fn<(text: string) => void>()
  user = userEvent.setup()
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} onAnnounce={onAnnounce} />
      <Probe />
    </PreflightProvider>,
  )
  app = screen.getByRole('application')
  app.getBoundingClientRect = () =>
    ({ ...RECT, right: 1100, bottom: 550, x: 100, y: 50 }) as DOMRect
})
const select = (name: string) => user.click(screen.getByRole('button', { name }))
const focusSelected = () =>
  document.querySelector<SVGElement>('[data-plan-item][aria-pressed="true"]')!.focus()

describe('keyboard', () => {
  test('Delete and Backspace remove the selected element, say so and keep the focus on the plan', async () => {
    await select('select east')
    app.focus()
    await user.keyboard('{Delete}')
    expect(walls().map((w) => w.id)).not.toContain(east!.id)
    expect(onAnnounce).toHaveBeenCalledWith('Wall deleted')
    expect(app).toHaveFocus()
    await select('select south')
    app.focus()
    await user.keyboard('{Backspace}')
    expect(walls().map((w) => w.id)).not.toContain(south!.id)
  })

  test('deleting a wall with an opening says the opening goes too', async () => {
    await select('select south')
    app.focus()
    await user.keyboard('{Delete}')
    expect(onAnnounce).toHaveBeenLastCalledWith('Wall and 1 opening deleted')
  })

  test('Delete does nothing without a selection or on something that cannot be deleted', async () => {
    app.focus()
    await user.keyboard('{Delete}')
    await select('select photo')
    app.focus()
    await user.keyboard('{Delete}')
    expect(walls()).toHaveLength(level.walls.length)
    expect(onAnnounce).not.toHaveBeenCalled()
  })

  test('Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo, and the focus does not get lost', async () => {
    await select('select east')
    app.focus()
    await user.keyboard('{Delete}')
    await user.keyboard('{Control>}z{/Control}')
    expect(walls().map((w) => w.id)).toContain(east!.id)
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    expect(walls().map((w) => w.id)).not.toContain(east!.id)
    await user.keyboard('{Control>}z{/Control}{Control>}y{/Control}')
    expect(walls().map((w) => w.id)).not.toContain(east!.id)
    expect(app).toHaveFocus()
  })

  test('undo and redo say what they did, and the focus stays on the element if it is still there', async () => {
    await select('select east')
    focusSelected()
    await user.keyboard('{ArrowRight}')
    await user.keyboard('{Control>}z{/Control}')
    expect(onAnnounce).toHaveBeenLastCalledWith('Undone: wall edited')
    expect(document.activeElement).toHaveAttribute('data-key', `wall:${east!.id}`)
    await user.keyboard('{Control>}y{/Control}')
    expect(onAnnounce).toHaveBeenLastCalledWith('Redone: wall edited')
    expect(document.activeElement).toHaveAttribute('data-key', `wall:${east!.id}`)
  })

  test('when the focused element goes with the step, the focus goes to the plan', async () => {
    await select('select east')
    focusSelected()
    await user.keyboard('{Delete}')
    await user.keyboard('{Control>}z{/Control}')
    await select('select east')
    focusSelected()
    await user.keyboard('{Control>}y{/Control}') // redo the delete: the focused wall is gone
    expect(walls().map((w) => w.id)).not.toContain(east!.id)
    expect(app).toHaveFocus()
    await user.keyboard('{Control>}z{/Control}{Control>}z{/Control}')
    expect(onAnnounce).toHaveBeenLastCalledWith('Nothing to undo')
  })

  test('arrow keys move the selected wall 5 cm, 50 cm with Shift, and say so', async () => {
    await select('select east')
    focusSelected()
    await user.keyboard('{ArrowRight}')
    expect(walls().find((w) => w.id === east!.id)).toMatchObject({ a: [8.05, 0], b: [8.05, 4] })
    await user.keyboard('{Shift>}{ArrowUp}{/Shift}')
    expect(walls().find((w) => w.id === east!.id)).toMatchObject({ a: [8.05, 0.5], b: [8.05, 4.5] })
    expect(onAnnounce).toHaveBeenLastCalledWith(expect.stringMatching(/^Wall 2 moved up 50 cm$/))
    expect(past()).toBe(2)
  })

  test('arrows on another element leave the selection alone and say how to select it', async () => {
    await select('select east')
    const other = screen.getByRole('button', { name: /^Wall 1, / })
    other.focus()
    await user.keyboard('{ArrowLeft}')
    expect(walls().find((w) => w.id === east!.id)).toMatchObject({ a: [8, 0] })
    expect(walls().find((w) => w.id === south!.id)).toMatchObject({ a: [0, 0], b: [8, 0] })
    expect(onAnnounce).toHaveBeenLastCalledWith('Press Enter to select Wall 1 first')
    expect(other).toHaveFocus()
  })

  test('from the canvas itself, with a selection, arrows still walk the elements', async () => {
    await select('select east')
    app.focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toHaveAttribute('data-plan-item')
    expect(past()).toBe(0)
  })

  test('selecting an element says what the arrows do with it', async () => {
    await user.click(screen.getByRole('button', { name: /^Wall 1, / }))
    expect(onAnnounce).toHaveBeenLastCalledWith(
      'Wall 1 selected. Arrows move it 5 cm, Shift 50 cm, Esc to deselect',
    )
  })

  test('arrows slide a selected opening along its wall and say when it cannot go further', async () => {
    await select('select door')
    focusSelected()
    await user.keyboard('{ArrowRight}')
    expect(walls()[0]!.openings[0]!.offsetM).toBe(2.05)
    await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}')
    expect(walls()[0]!.openings[0]!.offsetM).toBe(0.45)
    await user.keyboard('{ArrowLeft}')
    expect(onAnnounce).toHaveBeenLastCalledWith(expect.stringMatching(/can't move that way$/))
  })

  test('without a selection, or with one that cannot move, arrows still walk the elements', async () => {
    app.focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toHaveAttribute('data-plan-item')
    await select('select photo')
    app.focus()
    const before = JSON.stringify(walls())
    await user.keyboard('{ArrowRight}')
    expect(JSON.stringify(walls())).toBe(before)
    expect(document.activeElement).toHaveAttribute('data-plan-item')
  })

  test('Alt + arrows still pan the view and leave the scene alone', async () => {
    await select('select east')
    app.focus()
    const box = () => document.querySelector('svg')!.getAttribute('viewBox')
    const first = box()
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}')
    expect(box()).not.toBe(first)
    expect(past()).toBe(0)
  })

  test('the instructions say what the arrows do with a selection', () => {
    const help = document.getElementById(app.getAttribute('aria-describedby')!)!
    expect(help).toHaveTextContent(/selected.*5 cm.*Shift.*50 cm/i)
    expect(help).toHaveTextContent(/Delete/)
    expect(help).toHaveTextContent(/Ctrl\+Z/)
  })
})

describe('dragging', () => {
  const box = () => document.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number)
  /** Client coordinates of a point in metres, through the same view the canvas is showing. */
  const client = (m: Point) => {
    const [x, y, w, h] = box() as [number, number, number, number]
    const [px, py] = mToPx(m, CAL)
    return {
      clientX: RECT.left + ((px - x) / w) * RECT.width,
      clientY: RECT.top + ((py - y) / h) * RECT.height,
    }
  }
  const pointer = (type: string, init: Record<string, unknown>) =>
    fireEvent(
      document.querySelector('svg')!,
      Object.assign(createEvent(type, document.querySelector('svg')!, { bubbles: true }), {
        pointerId: 1,
        button: 0,
        isPrimary: true,
        ...init,
      }),
    )
  const drag = (from: Point, to: Point, extra: Record<string, unknown> = {}) => {
    pointer('pointerdown', client(from))
    pointer('pointermove', { ...client(to), ...extra })
    pointer('pointerup', { ...client(to), ...extra })
  }
  const eastNow = () => walls().find((w) => w.id === east!.id)!

  test('dragging an end of the selected wall moves it, snapped to the 5 cm grid, in one step', async () => {
    await select('select east')
    drag([8, 4], [8.5, 4.52])
    expect(eastNow()).toMatchObject({ a: [8, 0], b: [8.5, 4.5], prov: { source: 'user' } })
    expect(past()).toBe(1)
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
  })

  test('the end snaps to the end of another wall', async () => {
    await select('select east')
    drag([8, 4], [0.02, 4.01]) // the north-west corner of the flat
    expect(eastNow().b).toEqual([0, 4])
  })

  test('Alt turns the snapping off', async () => {
    await select('select east')
    drag([8, 4], [8.512, 4.523], { altKey: true })
    expect(eastNow().b[0]).toBeCloseTo(8.512, 2)
  })

  test('dragging the body of a wall moves both ends, and selects it', async () => {
    drag([8, 2], [8.3, 2.0])
    expect(eastNow()).toMatchObject({ a: [8.3, 0], b: [8.3, 4] })
    expect(screen.getByTestId('selection')).toHaveTextContent(east!.id)
    expect(past()).toBe(1)
  })

  test('a tiny movement is a click: nothing changes and there is no history', async () => {
    drag([8, 2], [8.002, 2])
    expect(eastNow()).toMatchObject({ a: [8, 0], b: [8, 4] })
    expect(past()).toBe(0)
  })

  test('Esc during the drag puts it back, with no history', async () => {
    await select('select east')
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', client([9, 4]))
    expect(eastNow().b[0]).toBe(9)
    fireEvent.keyDown(app, { key: 'Escape' })
    expect(eastNow().b).toEqual([8, 4])
    expect(past()).toBe(0)
    pointer('pointerup', client([9, 4]))
    expect(eastNow().b).toEqual([8, 4])
  })

  test('a lost pointer or a second finger cancels it', async () => {
    await select('select east')
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', client([9, 4]))
    pointer('pointercancel', {})
    expect(eastNow().b).toEqual([8, 4])
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', client([9, 4]))
    pointer('pointerdown', { ...client([8, 4]), pointerId: 2, isPrimary: false })
    expect(eastNow().b).toEqual([8, 4])
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
  })

  test('a wall too short to exist is not applied, and the reason is announced', async () => {
    await select('select east')
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', { ...client([8, 0.02]), altKey: true })
    expect(eastNow().b).toEqual([8, 4])
    expect(onAnnounce).toHaveBeenLastCalledWith(expect.stringMatching(/0\.05/))
    pointer('pointermove', client([8, 2]))
    expect(eastNow().b).toEqual([8, 2]) // the last valid place is kept going
    pointer('pointerup', client([8, 2]))
    expect(past()).toBe(1)
  })

  test('an end cannot leave an opening outside its wall, nor go past 1000 m', async () => {
    await select('select south')
    pointer('pointerdown', client([8, 0]))
    pointer('pointermove', { ...client([1, 0]), altKey: true })
    expect(walls()[0]!.b).toEqual([8, 0])
    expect(onAnnounce).toHaveBeenLastCalledWith('The opening would leave the wall')
    pointer('pointermove', { ...client([1500, 0]), altKey: true })
    expect(walls()[0]!.b).toEqual([8, 0])
    pointer('pointerup', client([1, 0]))
    expect(past()).toBe(0)
  })

  test('a wall dragged whole cannot leave the plane either', async () => {
    pointer('pointerdown', client([4, 0]))
    pointer('pointermove', { ...client([1500, 0]), altKey: true })
    expect(walls()[0]).toMatchObject({ a: [0, 0], b: [8, 0] })
    pointer('pointerup', client([1500, 0]))
    expect(past()).toBe(0)
  })

  test('Ctrl+Z in the middle of a drag only cancels the drag', async () => {
    await select('select east')
    focusSelected()
    await user.keyboard('{ArrowRight}')
    pointer('pointerdown', client([8.05, 4]))
    pointer('pointermove', client([9, 4]))
    fireEvent.keyDown(app, { key: 'z', ctrlKey: true })
    expect(eastNow()).toMatchObject({ a: [8.05, 0], b: [8.05, 4] })
    expect(past()).toBe(1)
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
  })

  test('the window losing the focus cancels the drag', async () => {
    await select('select east')
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', client([9, 4]))
    fireEvent.blur(window)
    expect(eastNow().b).toEqual([8, 4])
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
  })

  test('presses that are not a drag of a wall do nothing', async () => {
    pointer('pointerdown', client([4, 2])) // inside a room, not on a wall
    pointer('pointermove', client([5, 2]))
    pointer('pointerdown', { ...client([8, 2]), button: 2 })
    pointer('pointerdown', { ...client([8, 2]), isPrimary: false })
    pointer('pointermove', client([9, 2]))
    expect(past()).toBe(0)
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
    fireEvent.keyDown(app, { key: 'Escape' })
  })

  test('the click that ends a drag does not clear the selection', async () => {
    await select('select east')
    drag([8, 4], [8.5, 4])
    fireEvent.click(document.querySelector('svg')!)
    expect(screen.getByTestId('selection')).toHaveTextContent(east!.id)
    fireEvent.click(document.querySelector('svg')!)
    expect(screen.getByTestId('selection')).toHaveTextContent('null')
  })

  test('a guide marks what the end snaps to while it is dragged, and goes away after', async () => {
    await select('select east')
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', client([0.02, 4.01]))
    const guide = document.querySelector('[data-snap-guide]')!
    expect(guide).not.toBeNull()
    // the focus colour on a surface outline: seen on a light plan and on a dark one
    expect(guide.querySelector('circle.stroke-focus')).not.toBeNull()
    expect(guide.querySelector('circle.stroke-surface')).not.toBeNull()
    pointer('pointerup', client([0.02, 4.01]))
    expect(document.querySelector('[data-snap-guide]')).toBeNull()
  })

  test('the selected wall shows a handle on each end', async () => {
    expect(document.querySelectorAll('[data-handle]')).toHaveLength(0)
    await select('select east')
    expect(document.querySelectorAll('[data-handle]')).toHaveLength(2)
  })
})

describe('leaving the plan mid-gesture', () => {
  test('hiding the plan, as the 3D view does, cancels the drag', async () => {
    function Host() {
      const [on, setOn] = useState(true)
      return (
        <>
          {on && <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} />}
          <button onClick={() => setOn(false)}>hide</button>
          <Probe />
        </>
      )
    }
    document.body.innerHTML = ''
    render(
      <PreflightProvider initialScene={smallFlat}>
        <Host />
      </PreflightProvider>,
    )
    const canvas = screen.getByRole('application')
    canvas.getBoundingClientRect = () =>
      ({ ...RECT, right: 1100, bottom: 550, x: 100, y: 50 }) as DOMRect
    await user.click(screen.getByRole('button', { name: 'select east' }))
    const svg = document.querySelector('svg')!
    const send = (type: string, init: Record<string, unknown>) =>
      fireEvent(
        svg,
        Object.assign(createEvent(type, svg, { bubbles: true }), {
          pointerId: 1,
          button: 0,
          isPrimary: true,
          ...init,
        }),
      )
    const [vx, vy, vw, vh] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [
      number,
      number,
      number,
      number,
    ]
    const at = (m: Point) => {
      const [px, py] = mToPx(m, CAL)
      return {
        clientX: RECT.left + ((px - vx) / vw) * RECT.width,
        clientY: RECT.top + ((py - vy) / vh) * RECT.height,
      }
    }
    send('pointerdown', at([8, 4]))
    send('pointermove', at([9, 4]))
    expect(screen.getByTestId('gesture')).toHaveTextContent('true')
    await user.click(screen.getByRole('button', { name: 'hide' }))
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
    expect(walls().find((w) => w.id === east!.id)!.b).toEqual([8, 4])
  })
})
