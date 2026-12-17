import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi, type Mock } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { emptyScene, smallFlat } from '../../lib/preflight/test-scene'
import type { Tool } from '../../lib/preflight/tools'
import type { Point, Scene } from '../../lib/scene/schema'
import { PlanCanvas } from './PlanCanvas'
import { clickAt, client, placeCanvas, pointer } from './plan-test-utils'

// the walls of the small flat with no room: three closed loops waiting for one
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
      <output data-testid="selection">{JSON.stringify(state.selection)}</output>
      <output data-testid="past">{state.past.length}</output>
    </>
  )
}
const walls = () =>
  JSON.parse(screen.getByTestId('walls').textContent!) as Scene['levels'][0]['walls']
const rooms = () =>
  JSON.parse(screen.getByTestId('rooms').textContent!) as Scene['levels'][0]['rooms']

let announce: Mock<(text: string) => void>
let onTool: Mock<(tool: Tool) => void>
let app: HTMLElement
function setup(tool: Tool, scene: Scene = emptyScene) {
  announce = vi.fn<(text: string) => void>()
  onTool = vi.fn<(tool: Tool) => void>()
  const view = (t: Tool) => (
    <PreflightProvider initialScene={scene}>
      <PlanCanvas
        planUrl="/plan.png"
        widthPx={2400}
        heightPx={1200}
        tool={t}
        onTool={onTool}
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
const key = (k: string, init: Record<string, unknown> = {}) =>
  fireEvent.keyDown(app, { key: k, ...init })
const preview = () => document.querySelector('[data-preview]')

describe('Wall tool', () => {
  test('a click starts a wall and says what to do next', () => {
    setup('wall')
    clickAt([1, 1])
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/started.*click each corner/i))
    expect(walls()).toHaveLength(0)
  })

  test('each further click adds a wall from the last corner, selects it and keeps going', () => {
    setup('wall')
    clickAt([1.02, 1.01]) // snaps to the 5 cm grid
    clickAt([4, 1])
    clickAt([4, 3])
    expect(walls()).toHaveLength(2)
    expect(walls()[0]).toMatchObject({ a: [1, 1], b: [4, 1], prov: { source: 'user' } })
    expect(walls()[1]).toMatchObject({ a: [4, 1], b: [4, 3] })
    expect(screen.getByTestId('selection')).toHaveTextContent(walls()[1]!.id)
    expect(announce).toHaveBeenLastCalledWith('Wall added, 2.00 m')
  })

  test('is 0.20 on the outline and 0.10 inside it', () => {
    setup('wall', smallFlat)
    clickAt([2, 1])
    clickAt([2, 3])
    expect(walls().at(-1)).toMatchObject({ a: [2, 1], b: [2, 3], thicknessM: 0.1 })
    key('Escape')
    clickAt([8, 4])
    clickAt([9, 4])
    expect(walls().at(-1)).toMatchObject({ a: [8, 4], b: [9, 4], thicknessM: 0.2 })
  })

  test('shows the next segment with its length while the pointer moves, and nothing before', () => {
    setup('wall')
    expect(preview()).toBeNull()
    pointer('pointermove', client([3, 1]))
    expect(preview()).toBeNull()
    clickAt([1, 1])
    pointer('pointermove', client([4.02, 1.01]))
    expect(preview()).toHaveTextContent('3.00 m')
    fireEvent.pointerLeave(document.querySelector('svg')!)
    expect(preview()).not.toHaveTextContent('m') // the length goes with the pointer
    expect(preview()!.querySelectorAll('line')).toHaveLength(0)
  })

  test('the length sits beside the segment, out of the way of the room labels', () => {
    setup('wall')
    clickAt([1, 1])
    pointer('pointermove', client([4, 1]))
    const [line] = preview()!.querySelectorAll('line')
    const text = preview()!.querySelector('text')!
    const midY = (Number(line!.getAttribute('y1')) + Number(line!.getAttribute('y2'))) / 2
    expect(Math.abs(Number(text.getAttribute('y')) - midY)).toBeGreaterThan(2)
    clickAt([4, 1])
    pointer('pointermove', client([4, 3]))
    const [, vertical] = preview()!.querySelectorAll('line')
    const midX = (Number(vertical!.getAttribute('x1')) + Number(vertical!.getAttribute('x2'))) / 2
    expect(
      Math.abs(Number(preview()!.querySelector('text')!.getAttribute('x')) - midX),
    ).toBeGreaterThan(2)
  })

  test('a double click ends the chain without adding a corner', () => {
    setup('wall')
    clickAt([1, 1])
    clickAt([4, 1])
    clickAt([4, 1], { detail: 2 })
    expect(walls()).toHaveLength(1)
    expect(announce).toHaveBeenLastCalledWith('Wall finished')
    clickAt([6, 1]) // a new chain starts here, no wall yet
    expect(walls()).toHaveLength(1)
  })

  test('Esc ends the chain and keeps the walls; with no chain it does nothing special', () => {
    setup('wall')
    key('Escape')
    expect(announce).not.toHaveBeenCalled()
    clickAt([1, 1])
    clickAt([4, 1])
    key('Escape')
    expect(walls()).toHaveLength(1)
    expect(preview()).toBeNull()
    expect(announce).toHaveBeenLastCalledWith('Wall finished')
  })

  test('ignores a click on the last corner and Alt turns the snapping off', () => {
    setup('wall')
    clickAt([1, 1])
    clickAt([1.01, 1])
    expect(walls()).toHaveLength(0)
    clickAt([3.012, 1.023], { altKey: true })
    expect(walls()[0]!.b).toEqual([3.012, 1.023])
  })

  test('snaps the corner to the end of an existing wall', () => {
    setup('wall', smallFlat)
    clickAt([9, 6])
    clickAt([8.02, 3.98])
    expect(walls().at(-1)!.b).toEqual([8, 4])
  })

  test('undo while drawing drops the chain, and so does changing tool', () => {
    const { to } = setup('wall')
    clickAt([1, 1])
    clickAt([4, 1])
    key('z', { ctrlKey: true })
    expect(walls()).toHaveLength(0)
    expect(preview()).toBeNull()
    clickAt([1, 1])
    to('select')
    expect(preview()).toBeNull()
    to('wall')
    clickAt([4, 1])
    expect(walls()).toHaveLength(0) // started a new chain, not continued the old one
  })

  test('the click does not select the element under it, and the pointer is a crosshair', () => {
    setup('wall', smallFlat)
    clickAt([8, 2])
    expect(screen.getByTestId('selection')).toHaveTextContent('null')
    expect(app).toHaveClass('cursor-crosshair')
  })

  test('tells the person how, in the instructions', () => {
    setup('wall')
    const help = document.getElementById(app.getAttribute('aria-describedby')!)!
    expect(help).toHaveTextContent(/click to start a wall/i)
  })
})

describe('Room tool', () => {
  test('a click inside a closed loop makes the room, selects it and says its area', () => {
    setup('room', bare)
    clickAt([2.5, 2])
    expect(rooms()).toHaveLength(1)
    expect(rooms()[0]).toMatchObject({ name: '', type: 'other', prov: { source: 'user' } })
    expect(screen.getByTestId('selection')).toHaveTextContent(rooms()[0]!.id)
    expect(announce).toHaveBeenLastCalledWith('Room added, 20.0 m². Name it in the inspector.')
  })

  test('says so when the loop already is a room, and when there is no loop', () => {
    setup('room', smallFlat)
    clickAt([2.5, 2])
    expect(rooms()).toHaveLength(3)
    expect(announce).toHaveBeenLastCalledWith('That space already is a room')
    clickAt([20, 20])
    expect(announce).toHaveBeenLastCalledWith(
      'No closed loop of walls here. Hold Shift and click to draw the outline.',
    )
  })

  test('Shift and clicks draw the outline by hand, and Enter closes it', () => {
    setup('room')
    clickAt([10, 10], { shiftKey: true })
    clickAt([14, 10])
    expect(preview()).not.toBeNull()
    pointer('pointermove', client([14, 14]))
    clickAt([14, 14])
    key('Enter')
    expect(rooms()).toHaveLength(1)
    expect(rooms()[0]!.polygon).toEqual([
      [10, 10],
      [14, 10],
      [14, 14],
    ])
    expect(preview()).toBeNull()
  })

  test('a double click, or a click on the first point, closes it too', () => {
    setup('room')
    for (const p of [
      [10, 10],
      [14, 10],
      [14, 14],
    ] as Point[])
      clickAt(p, { shiftKey: true })
    clickAt([14, 14], { detail: 2 })
    expect(rooms()).toHaveLength(1)
    for (const p of [
      [20, 10],
      [24, 10],
      [24, 14],
    ] as Point[])
      clickAt(p, { shiftKey: true })
    clickAt([20.02, 10.01])
    expect(rooms()).toHaveLength(2)
  })

  test('Esc throws the outline away', () => {
    setup('room')
    clickAt([10, 10], { shiftKey: true })
    clickAt([14, 10])
    key('Escape')
    expect(preview()).toBeNull()
    expect(rooms()).toHaveLength(0)
    expect(announce).toHaveBeenLastCalledWith('Outline discarded')
  })

  test('refuses an outline that crosses itself or is too small, and lets it go on', () => {
    setup('room')
    for (const p of [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
    ] as Point[])
      clickAt(p, { shiftKey: true })
    key('Enter')
    expect(rooms()).toHaveLength(0)
    expect(announce).toHaveBeenLastCalledWith('The outline crosses itself')
    key('Escape')
    for (const p of [
      [10, 10],
      [10.5, 10],
      [10.5, 10.5],
    ] as Point[])
      clickAt(p, { shiftKey: true })
    key('Enter')
    expect(rooms()).toHaveLength(0)
    expect(announce).toHaveBeenLastCalledWith('Too small: a room needs at least 0.5 m²')
    expect(preview()).not.toBeNull()
  })

  test('Enter with fewer than three points says it needs more', () => {
    setup('room')
    clickAt([10, 10], { shiftKey: true })
    key('Enter')
    expect(announce).toHaveBeenLastCalledWith('A room needs at least three corners')
    clickAt([10.01, 10.01]) // on the last corner: nothing added
    expect(preview()).not.toBeNull()
  })
})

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
        ] as [Point, Point][]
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

describe('limits on the plan', () => {
  test('the Wall tool refuses a corner out of the plane and says why', () => {
    setup('wall')
    clickAt([1, 1])
    clickAt([1500, 1])
    expect(walls()).toHaveLength(0)
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/1000/))
  })

  test('a closed space under 0.5 m2 is not made a room', () => {
    setup('room', tiny)
    clickAt([10.2, 10.2])
    expect(rooms()).toHaveLength(0)
    expect(announce).toHaveBeenLastCalledWith('Too small: a room needs at least 0.5 m²')
  })

  test('an outline by hand stops at 200 corners', () => {
    setup('room')
    for (let i = 0; i < 201; i++) {
      const angle = (i / 201) * 2 * Math.PI
      clickAt([10 * Math.cos(angle), 10 * Math.sin(angle)], { shiftKey: true })
    }
    expect(announce).toHaveBeenLastCalledWith('At most 200 corners')
  }, 60_000)
})

describe('changing tool with something half done', () => {
  test('says what became of the drawing, and the new tool', () => {
    const { to } = setup('wall')
    clickAt([1, 1])
    to('select')
    expect(announce).toHaveBeenLastCalledWith('Wall finished. Select tool')
    to('room')
    clickAt([10, 10], { shiftKey: true })
    to('select')
    expect(announce).toHaveBeenLastCalledWith('Outline discarded. Select tool')
  })

  test('says nothing when nothing was half done', () => {
    const { to } = setup('wall')
    to('select')
    expect(announce).not.toHaveBeenCalled()
  })

  test('drops a drag in progress', () => {
    const { to } = setup('select', smallFlat)
    fireEvent.click(screen.getAllByRole('button', { name: /^Wall 2,/ })[0]!)
    pointer('pointerdown', client([8, 4]))
    pointer('pointermove', client([9, 4]))
    expect(walls()[1]!.b).toEqual([9, 4])
    to('wall')
    expect(walls()[1]!.b).toEqual([8, 4])
  })
})

describe('tool keys', () => {
  test('V, W and R pick the tool from the canvas, with either case', () => {
    setup('select')
    key('w')
    key('R')
    key('v')
    expect(onTool.mock.calls.map((c) => c[0])).toEqual(['wall', 'room', 'select'])
  })

  test('with a modifier they are left to the browser', () => {
    setup('select')
    key('W', { shiftKey: true })
    key('w', { ctrlKey: true })
    key('r', { metaKey: true })
    key('v', { altKey: true })
    expect(onTool).not.toHaveBeenCalled()
  })

  test('from an element of the plan too, and without a handler nothing breaks', () => {
    setup('select', smallFlat)
    screen.getAllByRole('button', { name: /^Wall 1,/ })[0]!.focus()
    fireEvent.keyDown(document.activeElement!, { key: 'w' })
    expect(onTool).toHaveBeenCalledWith('wall')
  })
})
