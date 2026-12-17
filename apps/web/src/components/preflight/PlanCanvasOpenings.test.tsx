import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi, type Mock } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Tool } from '../../lib/preflight/tools'
import type { Scene } from '../../lib/scene/schema'
import { PlanCanvas } from './PlanCanvas'
import { clickAt, client, placeCanvas, pointer } from './plan-test-utils'

function Probe() {
  const { state } = usePreflight()
  return (
    <>
      <output data-testid="openings">
        {JSON.stringify(state.scene.levels[0]!.walls.flatMap((w) => w.openings))}
      </output>
      <output data-testid="selection">{JSON.stringify(state.selection)}</output>
      <output data-testid="start">{JSON.stringify(state.scene.tour.start)}</output>
      <output data-testid="past">{state.past.length}</output>
      <output data-testid="gesture">{String(state.gesture !== null)}</output>
    </>
  )
}
const openings = () =>
  JSON.parse(
    screen.getByTestId('openings').textContent!,
  ) as Scene['levels'][0]['walls'][0]['openings']
const start = () => JSON.parse(screen.getByTestId('start').textContent!) as Scene['tour']['start']

const added = () => openings().find((o) => o.prov.source === 'user')!

let announce: Mock<(text: string) => void>
let app: HTMLElement
function setup(tool: Tool) {
  announce = vi.fn<(text: string) => void>()
  const view = (t: Tool) => (
    <PreflightProvider initialScene={smallFlat}>
      <PlanCanvas
        planUrl="/plan.png"
        widthPx={2400}
        heightPx={1200}
        tool={t}
        onAnnounce={announce}
      />
      <Probe />
    </PreflightProvider>
  )
  const { rerender } = render(view(tool))
  app = screen.getByRole('application')
  placeCanvas(app)
  return { to: (t: Tool) => rerender(view(t)) }
}
const before = smallFlat.levels[0]!.walls.flatMap((w) => w.openings).length

describe('Door and Window tools', () => {
  test('a click on a wall puts a door of 0.80 m there, selects it and says so', () => {
    setup('door')
    clickAt([6.5, 0.05])
    expect(openings()).toHaveLength(before + 1)
    expect(added()).toMatchObject({
      type: 'door',
      offsetM: 6.5,
      widthM: 0.8,
      heightM: 2.1,
      sillM: 0,
      prov: { source: 'user' },
    })
    expect(screen.getByTestId('selection')).toHaveTextContent(added().id)
    expect(announce).toHaveBeenLastCalledWith('Door added')
  })

  test('a window is 1.20 m wide with a 0.90 m sill', () => {
    setup('window')
    clickAt([6.5, 0.05])
    expect(added()).toMatchObject({ type: 'window', widthM: 1.2, sillM: 0.9 })
    expect(announce).toHaveBeenLastCalledWith('Window added')
  })

  test('a click away from every wall does nothing and says what to do', () => {
    setup('door')
    clickAt([4, 2])
    expect(openings()).toHaveLength(before)
    expect(screen.getByTestId('past')).toHaveTextContent('0')
    expect(announce).toHaveBeenLastCalledWith('Click on a wall to place a door')
  })

  test('a spot that is taken is refused, and the wall under the click is not selected', () => {
    setup('door')
    clickAt([2.2, 0])
    expect(openings()).toHaveLength(before)
    expect(announce).toHaveBeenLastCalledWith('No room for a door there')
    expect(screen.getByTestId('selection')).toHaveTextContent('null')
  })
})

describe('Tour start tool', () => {
  const press = (m: [number, number]) => pointer('pointerdown', client(m))
  const move = (m: [number, number]) => pointer('pointermove', client(m))
  const release = (m: [number, number]) => pointer('pointerup', client(m))

  test('press where it starts and drag where it looks, in one history step', () => {
    setup('start')
    press([2.52, 2.01])
    move([2.5, 3])
    expect(start()).toMatchObject({ position: [2.5, 2], yawDeg: 90, prov: { source: 'user' } })
    move([3.5, 2])
    release([3.5, 2])
    expect(start().yawDeg).toBe(0)
    expect(screen.getByTestId('past')).toHaveTextContent('1')
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
    expect(announce).toHaveBeenLastCalledWith('Tour start set, looking at 0°')
  })

  test('a press without a drag moves it and keeps the way it looks', () => {
    setup('start')
    const { yawDeg } = smallFlat.tour.start
    press([2.5, 2])
    release([2.5, 2])
    expect(start()).toMatchObject({ position: [2.5, 2], yawDeg })
  })

  test('refuses a place outside every room', () => {
    setup('start')
    press([20, 20])
    release([20, 20])
    expect(start().position).toEqual(smallFlat.tour.start.position)
    expect(screen.getByTestId('past')).toHaveTextContent('0')
    expect(announce).toHaveBeenLastCalledWith('The tour must start inside a room')
  })

  test('Esc during the drag puts it back; other buttons and fingers are not for it', () => {
    setup('start')
    press([2.5, 2])
    move([2.5, 3])
    fireEvent.keyDown(app, { key: 'Escape' })
    expect(start()).toEqual(smallFlat.tour.start)
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
    pointer('pointerdown', { ...client([2.5, 2]), button: 2 })
    pointer('pointerdown', { ...client([2.5, 2]), isPrimary: false })
    move([2.5, 3])
    expect(start()).toEqual(smallFlat.tour.start)
  })

  test('a place that is set selects the tour start', () => {
    setup('start')
    press([2.5, 2])
    release([2.5, 2])
    expect(screen.getByTestId('selection')).toHaveTextContent('"kind":"start"')
  })

  test('changing tool, or the window losing the focus, drops the aim and the tool still works', () => {
    const { to } = setup('start')
    press([2.5, 2])
    move([2.5, 3])
    to('select')
    expect(start()).toEqual(smallFlat.tour.start)
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
    to('start')
    press([2.5, 2])
    move([2.5, 3])
    fireEvent.blur(window)
    expect(start()).toEqual(smallFlat.tour.start)
    press([3, 2])
    release([3, 2])
    expect(start().position).toEqual([3, 2])
  })

  test('a pointer that is lost undoes the drag, and the click that follows does nothing', () => {
    setup('start')
    press([2.5, 2])
    move([2.5, 3])
    pointer('pointercancel', {})
    expect(start()).toEqual(smallFlat.tour.start)
    clickAt([2.5, 2])
    expect(screen.getByTestId('selection')).toHaveTextContent('null')
  })
})

describe('leaving the plan while aiming', () => {
  test('hiding the plan cancels the aim', () => {
    const view = (shown: boolean) => (
      <PreflightProvider initialScene={smallFlat}>
        {shown && <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} tool="start" />}
        <Probe />
      </PreflightProvider>
    )
    const { rerender } = render(view(true))
    placeCanvas(screen.getByRole('application'))
    pointer('pointerdown', client([2.5, 2]))
    pointer('pointermove', client([2.5, 3]))
    expect(screen.getByTestId('gesture')).toHaveTextContent('true')
    rerender(view(false))
    expect(screen.getByTestId('gesture')).toHaveTextContent('false')
    expect(start()).toEqual(smallFlat.tour.start)
  })
})
