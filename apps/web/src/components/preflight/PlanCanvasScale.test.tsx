import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi, type Mock } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Tool } from '../../lib/preflight/tools'
import { mToPx } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { PlanCanvas } from './PlanCanvas'
import { clickAt, placeCanvas } from './plan-test-utils'

const CAL = smallFlat.plan!.calibration

function Probe() {
  const { state } = usePreflight()
  return <output data-testid="past">{state.past.length}</output>
}

let announce: Mock<(text: string) => void>
let onScaleLine: Mock<(a: Point, b: Point) => void>
let onTool: Mock<(tool: Tool) => void>
let app: HTMLElement
function setup(tool: Tool) {
  announce = vi.fn<(text: string) => void>()
  onScaleLine = vi.fn<(a: Point, b: Point) => void>()
  onTool = vi.fn<(tool: Tool) => void>()
  const view = (t: Tool) => (
    <PreflightProvider initialScene={smallFlat}>
      <PlanCanvas
        planUrl="/plan.png"
        widthPx={2400}
        heightPx={1200}
        tool={t}
        onTool={onTool}
        onAnnounce={announce}
        onScaleLine={onScaleLine}
      />
      <Probe />
    </PreflightProvider>
  )
  const { rerender } = render(view(tool))
  app = screen.getByRole('application')
  placeCanvas(app)
  return { to: (t: Tool) => rerender(view(t)) }
}
const preview = () => document.querySelector('[data-preview="scale"]')

describe('Scale tool', () => {
  test('two clicks hand the segment, in plan pixels, to whoever asks for its length', () => {
    setup('scale')
    clickAt([1, 1])
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/click the other end/i))
    expect(onScaleLine).not.toHaveBeenCalled()
    clickAt([5, 1])
    const [a, b] = onScaleLine.mock.calls[0]!
    const [want, wantB] = [mToPx([1, 1], CAL), mToPx([5, 1], CAL)]
    expect(a[0]).toBeCloseTo(want[0], 1)
    expect(a[1]).toBeCloseTo(want[1], 1)
    expect(b[0]).toBeCloseTo(wantB[0], 1)
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/segment traced.*length/i))
    expect(screen.getByTestId('past')).toHaveTextContent('0') // tracing is not an edit
    expect(preview()).toBeNull()
  })

  test('draws the segment from the first click to the pointer, without snapping', () => {
    setup('scale')
    expect(preview()).toBeNull()
    clickAt([1.013, 1.007])
    expect(preview()).not.toBeNull()
  })

  test('a segment under 10 px is refused and the first end stays', () => {
    setup('scale')
    clickAt([1, 1])
    clickAt([1.01, 1])
    expect(onScaleLine).not.toHaveBeenCalled()
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/too short/i))
    expect(preview()).not.toBeNull()
  })

  test('Esc, undo and changing tool throw a half traced segment away', () => {
    const { to } = setup('scale')
    clickAt([1, 1])
    fireEvent.keyDown(app, { key: 'Escape' })
    expect(announce).toHaveBeenLastCalledWith(
      'Segment discarded. Open Scale in the inspector to try again.',
    )
    expect(preview()).toBeNull()
    clickAt([1, 1])
    to('select')
    expect(announce).toHaveBeenLastCalledWith('Segment discarded. Select tool')
    to('scale')
    expect(preview()).toBeNull()
  })

  test('the click does not select what is under it, and S asks for the tool', () => {
    setup('scale')
    clickAt([4, 0]) // on a wall
    expect(preview()).not.toBeNull()
    fireEvent.keyDown(app, { key: 's' })
    expect(onTool).toHaveBeenCalledWith('scale')
  })

  test('says how to use it, and how to do it without the pointer', () => {
    setup('scale')
    expect(app).toHaveAccessibleDescription(/scale tool.*click.*end.*inspector/i)
  })
})

describe('the 1 m ruler', () => {
  test('is as long on the screen as a metre of the plan', () => {
    setup('select')
    const ruler = document.querySelector<HTMLElement>('[data-ruler]')!
    expect(ruler.parentElement).toHaveTextContent('1 m')
    const [, , w] = document.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number)
    const screenPerPlanPx = 1071 / w! // the size of the canvas before it is measured
    expect(parseFloat(ruler.style.width)).toBeCloseTo(screenPerPlanPx / CAL.metersPerPx, 0)
  })
})
