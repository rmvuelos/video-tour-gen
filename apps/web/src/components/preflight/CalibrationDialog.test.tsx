import { render, screen, within } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { emptyScene, smallFlat } from '../../lib/preflight/test-scene'
import type { Calibration } from '../../lib/scene/schema'
import { CalibrationDialog } from './CalibrationDialog'

function Select({ wallIndex, children }: { wallIndex: number; children: ReactNode }) {
  const { state, dispatch } = usePreflight()
  useEffect(() => {
    dispatch({
      type: 'select',
      selection: { kind: 'wall', id: smallFlat.levels[0]!.walls[wallIndex]!.id },
    })
  }, [dispatch, wallIndex])
  return state.selection ? children : null
}

function Probe() {
  const { state, dispatch } = usePreflight()
  const cal = state.scene.plan!.calibration
  return (
    <>
      <output data-testid="cal">{JSON.stringify(cal)}</output>
      <output data-testid="past">{state.past.length}</output>
      <output data-testid="wall">{JSON.stringify(state.scene.levels[0]!.walls[0]?.b)}</output>
      <button onClick={() => dispatch({ type: 'undo' })}>probe undo</button>
    </>
  )
}
const cal = () => JSON.parse(screen.getByTestId('cal').textContent!) as Calibration
const past = () => screen.getByTestId('past').textContent

function setup(props: Partial<Parameters<typeof CalibrationDialog>[0]> = {}, scene = smallFlat) {
  const onApplied = vi.fn<(text: string) => void>()
  const onTrace = vi.fn<() => void>()
  const user = userEvent.setup()
  render(
    <PreflightProvider initialScene={scene}>
      <CalibrationDialog
        declaredAreaM2={50}
        initial={null}
        onApplied={onApplied}
        onTrace={onTrace}
        {...props}
      />
      <Probe />
    </PreflightProvider>,
  )
  return { user, onApplied, onTrace }
}
const fill = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, text: string) => {
  const field = screen.getByLabelText(label)
  await user.clear(field)
  await user.type(field, text)
}
const traceKnownLength = async (user: ReturnType<typeof userEvent.setup>, metres: string) => {
  await fill(user, /^Point A x/, '200')
  await fill(user, /^Point A y/, '1100')
  await fill(user, /^Point B x/, '1200')
  await fill(user, /^Point B y/, '1100')
  await fill(user, /^Length/, metres)
}

describe('tabs', () => {
  test('are a tablist: one selected, the known length first, each with its panel', () => {
    setup()
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['From a known length', 'From area'])
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[0]).toHaveAttribute('tabindex', '0')
    expect(tabs[1]).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('From a known length')
  })

  test('the arrows, Home and End move between them and select what they reach', async () => {
    const { user } = setup()
    screen.getAllByRole('tab')[0]!.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'From area' })).toHaveFocus()
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('From area')
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'From a known length' })).toHaveFocus()
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'From area' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('tab', { name: 'From a known length' })).toHaveFocus()
  })

  test('From area is not available without rooms, and says why', async () => {
    const { user } = setup({}, emptyScene)
    const tab = screen.getByRole('tab', { name: 'From area' })
    expect(tab).toHaveAttribute('aria-disabled', 'true')
    await user.click(tab)
    expect(screen.getByRole('tab', { name: 'From a known length' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(tab).toHaveAccessibleDescription(/trace at least one room/i)
  })
})

describe('from a known length', () => {
  test('is done with the keyboard alone: two ends in pixels and the metres', async () => {
    const { user, onApplied } = setup()
    await traceKnownLength(user, '5')
    await user.keyboard('{Enter}')
    expect(cal()).toMatchObject({ method: 'reference', prov: { source: 'user' } })
    expect(cal().metersPerPx).toBeCloseTo(0.005)
    expect(cal().reference).toEqual({ aPx: [200, 1100], bPx: [1200, 1100], lengthM: 5 })
    expect(onApplied).toHaveBeenCalledWith(expect.stringMatching(/scale set.*1 m = 200 px/i))
    expect(onApplied.mock.calls[0]![0]).toMatch(/rescaled/i)
  })

  test('rescaling the geometry is one undo step, and undo brings the old scale back', async () => {
    const { user } = setup()
    const before = screen.getByTestId('wall').textContent
    await traceKnownLength(user, '5')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(past()).toBe('1')
    expect(screen.getByTestId('wall').textContent).not.toBe(before)
    await user.click(screen.getByRole('button', { name: 'probe undo' }))
    expect(screen.getByTestId('wall').textContent).toBe(before)
    expect(cal().method).toBe('area')
  })

  test('starts from the segment traced on the plan', () => {
    setup({ initial: { aPx: [200.5, 1100], bPx: [900, 1100] } })
    expect(screen.getByLabelText(/^Point A x/)).toHaveValue('200.5')
    expect(screen.getByLabelText(/^Point B x/)).toHaveValue('900')
  })

  test('with nothing typed it says where, focuses the first one and changes nothing', async () => {
    const { user, onApplied } = setup()
    await fill(user, /^Point B y/, '1100')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter a number in Point A x, Point A y, Point B x, Length',
    )
    expect(screen.getByLabelText(/^Point A x/)).toHaveFocus()
    expect(screen.getByLabelText(/^Point A x/)).toBeInvalid()
    expect(past()).toBe('0')
    expect(onApplied).not.toHaveBeenCalled()
  })

  test('a length the backend would refuse stays on screen with the reason and the focus', async () => {
    const { user } = setup()
    await traceKnownLength(user, '0')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Length must be more than 0 and at most 1000 m',
    )
    expect(screen.getByLabelText(/^Length/)).toHaveFocus()
    expect(past()).toBe('0')
  })

  test('a segment past the image or too long to fit is refused with its reason', async () => {
    const { user } = setup()
    await traceKnownLength(user, '5')
    await fill(user, /^Point B x/, '3000')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/inside the plan/i)
    expect(screen.getByLabelText(/^Point A x/)).toHaveFocus()
    expect(past()).toBe('0')
  })

  test('repeating the same mistake says it again', async () => {
    const { user } = setup()
    await traceKnownLength(user, '0')
    const submit = screen.getByRole('button', { name: 'Use this scale' })
    await user.click(submit)
    const first = screen.getByRole('alert')
    await user.click(submit)
    expect(screen.getByRole('alert')).not.toBe(first)
  })

  test('offers to trace it on the plan instead', async () => {
    const { user, onTrace } = setup()
    await user.click(screen.getByRole('button', { name: 'Trace it on the plan' }))
    expect(onTrace).toHaveBeenCalledOnce()
  })
})

describe('picking a wall of the plan, the way to calibrate with the keyboard', () => {
  test('offers the walls with their length and takes the ends from the scene', async () => {
    const { user } = setup()
    const wall = screen.getByLabelText('Wall of the plan')
    expect(within(wall).getAllByRole('option')[1]).toHaveTextContent('Wall 1, 8.00 m now')
    await user.selectOptions(wall, '0')
    expect(screen.getByLabelText(/^Point A x/)).toHaveValue('200')
    expect(screen.getByLabelText(/^Point B x/)).toHaveValue('2200')
    await fill(user, /^Length/, '10')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(cal()).toMatchObject({ method: 'reference', reference: { lengthM: 10 } })
    expect(cal().metersPerPx).toBeCloseTo(0.005)
  })

  test('starts on the wall that is selected', () => {
    render(
      <PreflightProvider initialScene={smallFlat}>
        <Select wallIndex={2}>
          <CalibrationDialog
            declaredAreaM2={50}
            initial={null}
            onApplied={() => {}}
            onTrace={() => {}}
          />
        </Select>
      </PreflightProvider>,
    )
    expect(screen.getByLabelText('Wall of the plan')).toHaveValue('2')
  })

  test('with nothing chosen it asks for a wall and puts the focus on the select', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a wall of the plan')
    expect(screen.getByLabelText('Wall of the plan')).toHaveFocus()
  })

  test('the ends in pixels are an advanced mode, opened when they need fixing', async () => {
    const { user } = setup()
    const details = screen.getByText('Enter the ends in pixels').closest('details')!
    expect(details).not.toHaveAttribute('open')
    await user.selectOptions(screen.getByLabelText('Wall of the plan'), '0')
    await fill(user, /^Length/, '5')
    await fill(user, /^Point B x/, '3000')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(details).toHaveAttribute('open')
    expect(screen.getByLabelText(/^Point A x/)).toHaveFocus()
  })
})

describe('errors', () => {
  test('a flagged field points at its message, and stops being flagged when edited', async () => {
    const { user } = setup()
    await traceKnownLength(user, '0')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    const length = screen.getByLabelText(/^Length/)
    expect(length).toHaveAttribute('aria-invalid', 'true')
    expect(length).toHaveAccessibleDescription('Length must be more than 0 and at most 1000 m')
    await user.type(length, '5')
    expect(length).not.toHaveAttribute('aria-invalid')
  })

  test('the field to fix comes from the result: a bad segment lands on the ends', async () => {
    const { user } = setup()
    await traceKnownLength(user, '5')
    await fill(user, /^Point B x/, '205')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.getByRole('alert')).toHaveTextContent('use one of at least 10 px')
    expect(screen.getByLabelText(/^Point A x/)).toHaveFocus()
  })

  test('says what to change when the scale would break a wall', async () => {
    const { user } = setup()
    await traceKnownLength(user, '0.01')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/Use a longer length or a shorter segment/)
    expect(screen.getByLabelText(/^Length/)).toHaveFocus()
  })

  test('the length is required, and the ends stack in one column below sm', () => {
    setup()
    expect(screen.getByLabelText(/^Length/)).toBeRequired()
    expect(screen.getByLabelText(/^Point A x/).closest('div.grid')).toHaveClass('grid-cols-1')
  })
})

describe('tabs, round two', () => {
  test('from the area tab, which cannot be selected, the arrows still move from where the focus is', async () => {
    const { user } = setup({}, emptyScene)
    const [length, area] = screen.getAllByRole('tab')
    length!.focus()
    await user.keyboard('{ArrowRight}')
    expect(area).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(length).toHaveFocus() // not stuck on the area tab
  })

  test('the reason the area tab is off is text under the tabs, and a press says it again', async () => {
    const { user } = setup({}, emptyScene)
    expect(screen.getAllByText(/Trace at least one room first/)[0]).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'From area' }))
    expect(document.querySelector('div[role="status"]')).toHaveTextContent(
      'Trace at least one room first',
    )
  })

  test('is named by its heading and keeps Tab inside with the area panel mounted and hidden', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Set the scale' })).toHaveAttribute('id')
    expect(screen.getAllByRole('tabpanel', { hidden: true })[1]).toHaveAttribute('hidden')
  })
})

describe('the same scale', () => {
  test('says it was already that, instead of announcing a new scale', async () => {
    const { user, onApplied } = setup({ declaredAreaM2: 32 })
    await user.click(screen.getByRole('tab', { name: 'From area' }))
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(onApplied).toHaveBeenCalledWith('The scale was already that.')
  })
})

describe('from area', () => {
  async function area(props: Parameters<typeof setup>[0] = {}, scene = smallFlat) {
    const made = setup(props, scene)
    await made.user.click(screen.getByRole('tab', { name: 'From area' }))
    return made
  }

  test('shows the declared area, what the rooms add up to and the scale it would give', async () => {
    await area()
    const panel = screen.getByRole('tabpanel')
    expect(panel).toHaveTextContent('50 m² (usable)')
    expect(panel).toHaveTextContent('32.0 m²')
    expect(panel).toHaveTextContent('1 m = 200 px')
  })

  test('is a proposal: nothing changes until it is confirmed, then it is one step', async () => {
    const { user, onApplied } = await area()
    expect(past()).toBe('0')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(cal()).toMatchObject({ method: 'area', areaM2: 50, prov: { source: 'user' } })
    expect(past()).toBe('1')
    expect(onApplied).toHaveBeenCalledWith(expect.stringMatching(/scale set/i))
  })

  test('says so when the project declared no area', async () => {
    await area({ declaredAreaM2: undefined })
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/no area was declared/i)
    expect(screen.queryByRole('button', { name: 'Use this scale' })).toBeNull()
  })

  test('offers no tracing where it is not given a way to trace, and still takes the length', async () => {
    const { user, onApplied } = setup({ onTrace: undefined })
    expect(screen.queryByRole('button', { name: 'Trace it on the plan' })).toBeNull()
    expect(screen.queryByText(/Or trace a length/)).toBeNull()
    await traceKnownLength(user, '5')
    await user.click(screen.getByRole('button', { name: 'Use this scale' }))
    expect(onApplied).toHaveBeenCalledOnce()
  })
})
