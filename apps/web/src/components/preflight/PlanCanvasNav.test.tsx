import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { PlanCanvas } from './PlanCanvas'

const RECT = { left: 100, top: 50, width: 1000, height: 500 }

function setup() {
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} />
    </PreflightProvider>,
  )
  const app = screen.getByRole('application')
  app.getBoundingClientRect = () =>
    ({ ...RECT, right: 1100, bottom: 550, x: 100, y: 50 }) as DOMRect
  return app
}
const view = () => {
  const [x, y, w, h] = document
    .querySelector('svg')!
    .getAttribute('viewBox')!
    .split(' ')
    .map(Number)
  return { x: x!, y: y!, w: w!, h: h! }
}
const pointer = (type: string, el: Element, init: Record<string, number>) =>
  fireEvent(el, Object.assign(createEvent(type, el, { bubbles: true, ...init }), init))

let app: HTMLElement
beforeEach(() => {
  app = setup()
})

describe('zoom buttons', () => {
  test('plus and minus zoom by a fixed step around the middle', () => {
    const start = view()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const zoomed = view()
    expect(zoomed.w).toBeCloseTo(start.w / 1.25, 6)
    expect(zoomed.x + zoomed.w / 2).toBeCloseTo(start.x + start.w / 2, 6)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(view().w).toBeCloseTo(start.w, 6)
  })

  test('Fit brings the whole plan back', () => {
    const start = view()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fit plan to view' }))
    expect(view()).toEqual(start)
  })

  test('show their short visible labels', () => {
    expect(screen.getByRole('button', { name: 'Zoom in' })).toHaveTextContent('+')
    expect(screen.getByRole('button', { name: 'Zoom out' })).toHaveTextContent('−')
    expect(screen.getByRole('button', { name: 'Fit plan to view' })).toHaveTextContent('Fit')
  })
})

describe('keyboard zoom', () => {
  test('plus, minus and zero on the canvas', () => {
    const start = view()
    fireEvent.keyDown(app, { key: '+' })
    expect(view().w).toBeCloseTo(start.w / 1.25, 6)
    fireEvent.keyDown(app, { key: '-' })
    expect(view().w).toBeCloseTo(start.w, 6)
    fireEvent.keyDown(app, { key: '=' })
    fireEvent.keyDown(app, { key: '0' })
    expect(view()).toEqual(start)
  })
})

describe('wheel', () => {
  test('ctrl or cmd + wheel zooms around the pointer and keeps the page from scrolling', () => {
    const start = view()
    const wheel = createEvent.wheel(app, { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 50 }) // top-left
    fireEvent(app, wheel)
    expect(wheel.defaultPrevented).toBe(true)
    const next = view()
    expect(next.w).toBeLessThan(start.w)
    expect(next.x).toBeCloseTo(start.x, 6) // the corner under the pointer stays put
    expect(next.y).toBeCloseTo(start.y, 6)
    fireEvent.click(screen.getByRole('button', { name: 'Fit plan to view' }))
    fireEvent.wheel(app, { deltaY: -100, metaKey: true, clientX: 600, clientY: 300 })
    expect(view().w).toBeLessThan(start.w)
  })

  test('a plain wheel scrolls the page: it does not zoom nor get prevented', () => {
    const start = view()
    const wheel = createEvent.wheel(app, { deltaY: -200, clientX: 600, clientY: 300 })
    fireEvent(app, wheel)
    expect(wheel.defaultPrevented).toBe(false)
    expect(view()).toEqual(start)
  })

  test('scrolling the other way zooms out', () => {
    const start = view()
    fireEvent.wheel(app, { deltaY: 100, ctrlKey: true, clientX: 600, clientY: 300 })
    expect(view().w).toBeGreaterThan(start.w)
  })

  test('a trackpad pinch (small deltas) zooms faster than a mouse wheel notch', () => {
    const start = view()
    fireEvent.wheel(app, { deltaY: -10, ctrlKey: true, clientX: 600, clientY: 300 })
    expect(view().w).toBeCloseTo(start.w / Math.exp(0.1), 6)
  })

  test('line-based wheels (Firefox) count as 16 px per line', () => {
    const start = view()
    fireEvent.wheel(app, { deltaY: -6, deltaMode: 1, ctrlKey: true, clientX: 600, clientY: 300 })
    expect(view().w).toBeCloseTo(start.w / Math.exp(6 * 16 * 0.002), 6)
  })
})

describe('keyboard guards', () => {
  test('browser shortcuts (ctrl, cmd, alt + key) are left alone', () => {
    const start = view()
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const e = createEvent.keyDown(app, { key: '+', ...mod })
      fireEvent(app, e)
      expect(e.defaultPrevented).toBe(false)
    }
    fireEvent.keyDown(app, { key: '0', ctrlKey: true })
    expect(view()).toEqual(start)
  })

  test('plus, minus and zero are handled, so the page does not react to them', () => {
    for (const key of ['+', '-', '0']) {
      const e = createEvent.keyDown(app, { key })
      fireEvent(app, e)
      expect(e.defaultPrevented).toBe(true)
    }
  })

  test('keys typed on a control inside the canvas are not hijacked', () => {
    const start = view()
    const fit = screen.getByRole('button', { name: 'Fit plan to view' })
    const zoom = createEvent.keyDown(fit, { key: '+' })
    fireEvent(fit, zoom)
    expect(zoom.defaultPrevented).toBe(false)
    fireEvent.keyDown(fit, { key: ' ' })
    expect(app.style.cursor).toBe('')
    expect(view()).toEqual(start)
  })

  test('the controls are not inside the application region', () => {
    expect(app).not.toContainElement(screen.getByRole('button', { name: 'Zoom in' }))
  })

  test('space on the canvas is prevented, so the page does not scroll', () => {
    const e = createEvent.keyDown(app, { key: ' ' })
    fireEvent(app, e)
    expect(e.defaultPrevented).toBe(true)
  })
})

describe('moving the view without dragging', () => {
  const zoomedIn = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    return view()
  }

  test('alt + arrows move the view by a tenth of it', () => {
    const start = zoomedIn()
    fireEvent.keyDown(app, { key: 'ArrowRight', altKey: true })
    expect(view().x).toBeCloseTo(start.x + 0.1 * start.w, 6)
    fireEvent.keyDown(app, { key: 'ArrowDown', altKey: true })
    expect(view().y).toBeCloseTo(start.y + 0.1 * start.h, 6)
    fireEvent.keyDown(app, { key: 'ArrowLeft', altKey: true })
    fireEvent.keyDown(app, { key: 'ArrowUp', altKey: true })
    expect(view().x).toBeCloseTo(start.x, 6)
    expect(view().y).toBeCloseTo(start.y, 6)
  })

  test('the pan buttons do the same', () => {
    const start = zoomedIn()
    fireEvent.click(screen.getByRole('button', { name: 'Pan right' }))
    expect(view().x).toBeCloseTo(start.x + 0.1 * start.w, 6)
    fireEvent.click(screen.getByRole('button', { name: 'Pan down' }))
    expect(view().y).toBeCloseTo(start.y + 0.1 * start.h, 6)
    fireEvent.click(screen.getByRole('button', { name: 'Pan left' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pan up' }))
    expect(view().x).toBeCloseTo(start.x, 6)
    expect(view().y).toBeCloseTo(start.y, 6)
  })

  test('the instructions say how', () => {
    expect(document.body).toHaveTextContent('Alt+arrows')
  })
})

describe('gestures', () => {
  test('a press on a control is not the start of a gesture', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const start = view()
    const plus = screen.getByRole('button', { name: 'Zoom in' })
    pointer('pointerdown', plus, { pointerId: 1, button: 1, clientX: 500, clientY: 300 })
    pointer('pointermove', plus, { pointerId: 1, clientX: 600, clientY: 300 })
    expect(view()).toEqual(start)
  })

  test('the middle button does not autoscroll', () => {
    const down = createEvent.mouseDown(app, { button: 1 })
    fireEvent(app, down)
    expect(down.defaultPrevented).toBe(true)
    const aux = createEvent(
      'auxclick',
      app,
      { button: 1 },
      { EventType: 'MouseEvent', defaultInit: { bubbles: true, cancelable: true } },
    )
    fireEvent(app, aux)
    expect(aux.defaultPrevented).toBe(true)
  })

  test('a lost pointer capture forgets the finger, so a lone touch cannot pinch', () => {
    const start = view()
    pointer('pointerdown', app, { pointerId: 1, button: 0, clientX: 500, clientY: 300 })
    fireEvent(app, createEvent('lostpointercapture', app, { bubbles: true }))
    pointer('pointerdown', app, { pointerId: 2, button: 0, clientX: 700, clientY: 300 })
    pointer('pointermove', app, { pointerId: 2, clientX: 900, clientY: 300 })
    expect(view().w).toBe(start.w) // one finger only: nothing to pinch
  })

  test('blur forgets the fingers too', () => {
    const start = view()
    pointer('pointerdown', app, { pointerId: 1, button: 0, clientX: 500, clientY: 300 })
    fireEvent.blur(app)
    pointer('pointerdown', app, { pointerId: 2, button: 0, clientX: 700, clientY: 300 })
    pointer('pointermove', app, { pointerId: 2, clientX: 900, clientY: 300 })
    expect(view().w).toBe(start.w)
  })

  test('the page may scroll vertically until two fingers are down', () => {
    expect(app.className).toContain('touch-pan-y')
    pointer('pointerdown', app, { pointerId: 1, button: 0, clientX: 500, clientY: 300 })
    pointer('pointerdown', app, { pointerId: 2, button: 0, clientX: 700, clientY: 300 })
    expect(app.className).toContain('touch-none')
    pointer('pointerup', app, { pointerId: 2 })
    expect(app.className).toContain('touch-pan-y')
  })
})

describe('pan', () => {
  const drag = (button: number, from: number, to: number) => {
    pointer('pointerdown', app, { pointerId: 1, button, clientX: from, clientY: 300 })
    pointer('pointermove', app, { pointerId: 1, button, clientX: to, clientY: 300 })
    pointer('pointerup', app, { pointerId: 1, button, clientX: to, clientY: 300 })
  }
  const zoomed = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    return view()
  }

  test('space and drag moves the plan with the pointer', () => {
    const start = zoomed()
    fireEvent.keyDown(app, { key: ' ' })
    drag(0, 500, 600) // 100 px of 1000: a tenth of the canvas to the right
    expect(view().x).toBeCloseTo(start.x - 0.1 * start.w, 6)
    expect(view().w).toBe(start.w)
    fireEvent.keyUp(app, { key: ' ' })
  })

  test('the middle button drags without space', () => {
    const start = zoomed()
    drag(1, 500, 600)
    expect(view().x).toBeCloseTo(start.x - 0.1 * start.w, 6)
  })

  test('a plain drag does not pan', () => {
    const start = zoomed()
    drag(0, 500, 600)
    expect(view()).toEqual(start)
  })

  test('releasing space ends the pan mode', () => {
    const start = zoomed()
    fireEvent.keyDown(app, { key: ' ' })
    fireEvent.keyUp(app, { key: ' ' })
    drag(0, 500, 600)
    expect(view()).toEqual(start)
  })

  test('losing focus ends the pan mode too', () => {
    const start = zoomed()
    fireEvent.keyDown(app, { key: ' ' })
    fireEvent.blur(app)
    drag(0, 500, 600)
    expect(view()).toEqual(start)
  })

  test('the click that ends a pan does not select what is under the pointer', () => {
    zoomed()
    fireEvent.keyDown(app, { key: ' ' })
    drag(0, 500, 600)
    const room = screen.getByRole('button', { name: /^Room Salón/ })
    fireEvent.click(room)
    expect(room).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(room) // the next click is a real one
    expect(room).toHaveAttribute('aria-pressed', 'true')
  })

  test('two fingers spreading zoom in, moving together pan', () => {
    const start = view()
    pointer('pointerdown', app, {
      pointerId: 1,
      pointerType: 0,
      button: 0,
      clientX: 500,
      clientY: 300,
    })
    pointer('pointerdown', app, {
      pointerId: 2,
      pointerType: 0,
      button: 0,
      clientX: 700,
      clientY: 300,
    })
    pointer('pointermove', app, { pointerId: 2, clientX: 900, clientY: 300 })
    const spread = view()
    expect(spread.w).toBeLessThan(start.w)
    pointer('pointermove', app, { pointerId: 1, clientX: 600, clientY: 300 })
    pointer('pointermove', app, { pointerId: 2, clientX: 1000, clientY: 300 })
    expect(view().x).toBeLessThan(spread.x) // fingers went right: the plan followed
    pointer('pointerup', app, { pointerId: 1 })
    pointer('pointercancel', app, { pointerId: 2 })
    pointer('pointermove', app, { pointerId: 2, clientX: 300, clientY: 300 }) // lifted: no effect
    expect(view().w).toBeLessThanOrEqual(spread.w)
  })
})

test('the canvas takes its aspect from its size, so nothing is letterboxed', () => {
  const { w, h } = view()
  expect(w / h).toBeCloseTo(1071 / 515, 6)
})

describe('reveal', () => {
  const mount = (reveal: { point: [number, number]; nonce: number } | null) => (
    <PreflightProvider initialScene={smallFlat}>
      <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} reveal={reveal} />
    </PreflightProvider>
  )

  test('centres the view on a point in metres, once per request', () => {
    cleanup()
    const { rerender } = render(mount(null))
    const before = view()
    rerender(mount({ point: [8, 4], nonce: 1 })) // (8, 4) m -> (2200, 100) px
    const after = view()
    expect(after.x + after.w / 2).toBeCloseTo(2200, 6)
    expect(after.y + after.h / 2).toBeCloseTo(100, 6)
    expect(after.w).toBe(before.w) // moved, not zoomed
    fireEvent.click(screen.getByRole('button', { name: 'Fit plan to view' }))
    rerender(mount({ point: [8, 4], nonce: 1 })) // same request again: nothing happens
    expect(view().x + view().w / 2).toBeCloseTo(1200, 6)
    rerender(mount({ point: [8, 4], nonce: 2 }))
    expect(view().x + view().w / 2).toBeCloseTo(2200, 6)
  })
})

describe('focus is never hidden (WCAG 2.4.11)', () => {
  const rectOf = (left: number, top: number) =>
    ({ left, top, width: 20, height: 20, right: left + 20, bottom: top + 20 }) as DOMRect
  const focusAt = (left: number, top: number) => {
    const item = screen.getByRole('button', { name: /^Room Salón/ })
    item.getBoundingClientRect = () => rectOf(left, top)
    act(() => item.focus())
  }
  const centre = () => ({ x: view().x + view().w / 2, y: view().y + view().h / 2 })

  test('an element out of the view is brought to the middle', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const before = view()
    focusAt(1090, 300) // its middle is on the right edge of the canvas
    expect(centre().x).toBeCloseTo(before.x + before.w, 6)
    expect(view().w).toBe(before.w)
  })

  test('so is one under the controls at the bottom', () => {
    const before = centre()
    focusAt(300, 520) // inside the box but in the bottom strip the controls cover
    expect(centre().y).toBeGreaterThan(before.y)
  })

  test('an element in the free zone leaves the view alone', () => {
    const before = view()
    focusAt(500, 200)
    expect(view()).toEqual(before)
  })
})

describe('resizing', () => {
  function withObserver() {
    let notify: (entries: unknown[]) => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: unknown[]) => void) {
          notify = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    cleanup()
    render(
      <PreflightProvider initialScene={smallFlat}>
        <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} />
      </PreflightProvider>,
    )
    return (width: number, height: number) =>
      act(() => notify([{ contentRect: { width, height } }]))
  }
  afterEach(() => vi.unstubAllGlobals())

  test('a view nobody moved keeps the whole plan in sight as the canvas changes shape', () => {
    const resize = withObserver()
    resize(2000, 400) // a much wider canvas
    const { x, y, w, h } = view()
    expect(w / h).toBeCloseTo(5, 6)
    expect(y).toBeLessThan(0)
    expect(y + h).toBeGreaterThan(1200)
    expect(x + w / 2).toBeCloseTo(1200, 6)
  })

  test('a view the person zoomed keeps its centre and width', () => {
    const resize = withObserver()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const zoomed = view()
    resize(600, 600)
    const after = view()
    expect(after.w).toBeCloseTo(zoomed.w, 6)
    expect(after.x + after.w / 2).toBeCloseTo(zoomed.x + zoomed.w / 2, 6)
  })
})
