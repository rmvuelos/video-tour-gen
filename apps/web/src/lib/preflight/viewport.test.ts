import { describe, expect, test } from 'vitest'
import { centerOn, fit, panBy, pinch, reaspect, zoomAt, type Frame, type View } from './viewport'

const frame: Frame = { content: { w: 2400, h: 1200 }, aspect: 1071 / 515 }
const center = (v: View) => [v.x + v.w / 2, v.y + v.h / 2]
const at = (v: View, fx: number, fy: number) => [v.x + fx * v.w, v.y + fy * v.h]
const close = (a: number[], b: number[]) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i]!, 6))

describe('fit', () => {
  const view = fit(frame)
  test('shows the whole plan, centred, with a margin', () => {
    close(center(view), [1200, 600])
    expect(view.x).toBeLessThan(0)
    expect(view.x + view.w).toBeGreaterThan(2400)
    expect(view.y).toBeLessThan(0)
    expect(view.y + view.h).toBeGreaterThan(1200)
  })
  test('has the aspect of the canvas, so nothing is letterboxed', () => {
    expect(view.w / view.h).toBeCloseTo(frame.aspect, 9)
  })
  test('a tall plan is fitted by its height', () => {
    const tall = fit({ content: { w: 600, h: 2400 }, aspect: 2 })
    expect(tall.h).toBeCloseTo(2400 * 1.08, 6)
  })
})

describe('zoomAt', () => {
  const start = fit(frame)
  test('keeps the point under the cursor where it was', () => {
    const next = zoomAt(start, 2, 0.25, 0.7, frame)
    expect(next.w).toBeCloseTo(start.w / 2, 6)
    close(at(next, 0.25, 0.7), at(start, 0.25, 0.7))
  })
  test('zooming out is the inverse of zooming in', () => {
    const there = zoomAt(start, 1.25, 0.5, 0.5, frame)
    const back = zoomAt(there, 1 / 1.25, 0.5, 0.5, frame)
    close([back.x, back.y, back.w, back.h], [start.x, start.y, start.w, start.h])
  })
  test('stops at 20x in', () => {
    const near = zoomAt(start, 1e6, 0.5, 0.5, frame)
    expect(near.w).toBeCloseTo(start.w / 20, 6)
  })
  test('stops at 2x out', () => {
    const far = zoomAt(start, 1e-6, 0.5, 0.5, frame)
    expect(far.w).toBeCloseTo(start.w * 2, 6)
  })
  test('keeps the aspect of the canvas', () => {
    const next = zoomAt(start, 3, 0.1, 0.9, frame)
    expect(next.w / next.h).toBeCloseTo(frame.aspect, 9)
  })
  test('ignores a factor that is not a positive number', () => {
    expect(zoomAt(start, 0, 0.5, 0.5, frame)).toBe(start)
    expect(zoomAt(start, Number.NaN, 0.5, 0.5, frame)).toBe(start)
  })
})

describe('panBy', () => {
  const start = zoomAt(fit(frame), 4, 0.5, 0.5, frame)
  test('dragging right moves the plan right: the view goes left', () => {
    const next = panBy(start, 0.1, 0, frame)
    expect(next.x).toBeCloseTo(start.x - 0.1 * start.w, 6)
    expect(next.y).toBe(start.y)
    expect(next.w).toBe(start.w)
  })
  test('dragging down moves the view up', () => {
    expect(panBy(start, 0, 0.2, frame).y).toBeCloseTo(start.y - 0.2 * start.h, 6)
  })
  test('cannot take the centre out of the plan', () => {
    close(center(panBy(start, -50, 50, frame)), [2400, 0])
    close(center(panBy(start, 50, -50, frame)), [0, 1200])
  })
})

describe('centerOn', () => {
  test('puts a point in the middle without zooming', () => {
    const start = zoomAt(fit(frame), 4, 0.5, 0.5, frame)
    const next = centerOn(start, [300, 900], frame)
    close(center(next), [300, 900])
    expect(next.w).toBe(start.w)
  })
  test('a point outside the plan is pulled back to its edge', () => {
    close(center(centerOn(fit(frame), [-100, 5000], frame)), [0, 1200])
  })
})

describe('reaspect', () => {
  test('keeps the centre and the width when the canvas changes shape', () => {
    const start = zoomAt(fit(frame), 3, 0.2, 0.2, frame)
    const next = reaspect(start, 1)
    close(center(next), center(start))
    expect(next.w).toBe(start.w)
    expect(next.h).toBeCloseTo(start.w, 6)
  })
  test('is the same view when the shape did not change', () => {
    const start = fit(frame)
    expect(reaspect(start, frame.aspect)).toBe(start)
  })
})

describe('pinch', () => {
  const start = fit(frame)
  test('spreading two fingers zooms in around their middle', () => {
    const next = pinch(start, [0.4, 0.5], [0.6, 0.5], [0.3, 0.5], [0.7, 0.5], frame)
    expect(next.w).toBeCloseTo(start.w / 2, 6)
    close(center(next), center(start))
  })
  test('moving both fingers pans', () => {
    const next = pinch(start, [0.4, 0.5], [0.6, 0.5], [0.5, 0.5], [0.7, 0.5], frame)
    expect(next.w).toBeCloseTo(start.w, 6)
    expect(next.x).toBeLessThan(start.x)
  })
  test('two fingers on the same spot do nothing', () => {
    expect(pinch(start, [0.5, 0.5], [0.5, 0.5], [0.4, 0.4], [0.6, 0.6], frame)).toBe(start)
  })
})
