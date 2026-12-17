import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { emptyScene, smallFlat } from '../../lib/preflight/test-scene'
import type { Calibration } from '../../lib/scene/schema'
import { CalibrationDialog } from './CalibrationDialog'

function Probe() {
  const { state, dispatch } = usePreflight()
  const cal = state.scene.plan!.calibration
  return (
    <>
      <output data-testid="cal">{JSON.stringify(cal)}</output>
      <output data-testid="past">{state.past.length}</output>
      <output data-testid="wall">{JSON.stringify(state.scene.levels[0]!.walls[0]!.b)}</output>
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
    expect(screen.getByRole('alert')).toHaveTextContent('More than 0 and up to 1000 m')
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
})
