// Shared by the canvas tests: where a point of the plan is on the screen, and pointer events.
import { createEvent, fireEvent } from '@testing-library/react'
import { smallFlat } from '../../lib/preflight/test-scene'
import { mToPx } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'

const RECT = { left: 100, top: 50, width: 1000, height: 500 }
const CAL = smallFlat.plan!.calibration

/** Gives the canvas the box the tests do their sums in. */
export function placeCanvas(app: HTMLElement) {
  app.getBoundingClientRect = () =>
    ({ ...RECT, right: 1100, bottom: 550, x: 100, y: 50 }) as DOMRect
}

/** Client coordinates of a point in metres, through the view the canvas is showing now. */
export function client(m: Point) {
  const [x, y, w, h] = document
    .querySelector('svg')!
    .getAttribute('viewBox')!
    .split(' ')
    .map(Number) as [number, number, number, number]
  const [px, py] = mToPx(m, CAL)
  return {
    clientX: RECT.left + ((px - x) / w) * RECT.width,
    clientY: RECT.top + ((py - y) / h) * RECT.height,
  }
}

// jsdom has no PointerEvent, and the fields of its MouseEvent are read-only: set them by hand
function fire(type: string, init: Record<string, unknown>) {
  const svg = document.querySelector('svg')!
  const event = createEvent(type, svg, { bubbles: true })
  for (const [key, value] of Object.entries(init)) {
    Object.defineProperty(event, key, { value, configurable: true })
  }
  fireEvent(svg, event)
}

export const pointer = (type: string, init: Record<string, unknown>) =>
  fire(type, { pointerId: 1, button: 0, isPrimary: true, ...init })

/** A click on a point of the plan, as the browser sends it (`detail` counts the clicks). */
export const clickAt = (m: Point, init: Record<string, unknown> = {}) =>
  fire('click', { detail: 1, ...client(m), ...init })
