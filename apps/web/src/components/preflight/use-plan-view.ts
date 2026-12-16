import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react'
import type { Size } from '../../lib/use-element-size'
import {
  centerOn,
  fit,
  pinch,
  panBy,
  reaspect,
  zoomAt,
  type Frame,
  type View,
} from '../../lib/preflight/viewport'

const ZOOM_STEP = 1.25
const WHEEL_SPEED = 0.002
const PINCH_WHEEL_SPEED = 0.01 // a trackpad pinch arrives as ctrl + wheel with small deltas
const PINCH_MAX_DELTA = 50 // a mouse wheel notch is 100 or more
const KEY_PAN = 0.1 // fraction of the view per key press or button
const LINE_PX = 16 // Firefox reports mouse wheels in lines
const MIDDLE_BUTTON = 1

type Fraction = [number, number]

/**
 * The viewBox of the canvas and the gestures that move it: ctrl/cmd + wheel (a plain wheel scrolls
 * the page), pinch, two-finger pan, middle button, and space + drag. Nothing animates: a view change is immediate, so reduced motion needs
 * no special case.
 */
export function usePlanView(
  ref: RefObject<HTMLElement | null>,
  content: Frame['content'],
  size: Size,
) {
  const frame = useMemo<Frame>(
    () => ({ content, aspect: size.width / size.height }),
    [content, size.width, size.height],
  )
  // null until the person moves the view: it then stays fitted as the canvas changes shape
  const [stored, setStored] = useState<View | null>(null)
  const view = stored ? reaspect(stored, frame.aspect) : fit(frame)
  const update = useCallback(
    (change: (v: View) => View) =>
      setStored((prev) => change(prev ? reaspect(prev, frame.aspect) : fit(frame))),
    [frame],
  )
  const fraction = useCallback(
    (e: { clientX: number; clientY: number }): Fraction => {
      const rect = ref.current?.getBoundingClientRect()
      const [w, h] = [rect?.width || size.width, rect?.height || size.height]
      return [(e.clientX - (rect?.left ?? 0)) / w, (e.clientY - (rect?.top ?? 0)) / h]
    },
    [ref, size],
  )

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // not a React prop: React listens to wheel as passive, which cannot stop the page scrolling
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return // let the page scroll
      e.preventDefault()
      const [fx, fy] = fraction(e)
      const delta = e.deltaY * (e.deltaMode === 1 ? LINE_PX : 1)
      const pinching = e.ctrlKey && Math.abs(delta) < PINCH_MAX_DELTA
      const speed = pinching ? PINCH_WHEEL_SPEED : WHEEL_SPEED
      update((v) => zoomAt(v, Math.exp(-delta * speed), fx, fy, frame))
    }
    // the middle button would start the browser's autoscroll
    const noMiddle = (e: MouseEvent) => e.button === MIDDLE_BUTTON && e.preventDefault()
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('mousedown', noMiddle)
    el.addEventListener('auxclick', noMiddle)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('mousedown', noMiddle)
      el.removeEventListener('auxclick', noMiddle)
    }
  }, [ref, fraction, update, frame])

  const pointers = useRef(new Map<number, Fraction>())
  const dragging = useRef<number | null>(null)
  const moved = useRef(false)
  const space = useRef(false)
  const [spaceDown, setSpaceDown] = useState(false)
  const [multiTouch, setMultiTouch] = useState(false)
  const forget = () => {
    pointers.current.clear()
    dragging.current = null
    setMultiTouch(false)
  }
  const setSpace = (down: boolean) => {
    space.current = down
    setSpaceDown(down)
  }

  const gestureProps = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if ((e.target as Element).closest('button')) return // a press on a control is not a gesture
      if (pointers.current.size === 0) moved.current = false
      pointers.current.set(e.pointerId, fraction(e))
      const panning = e.button === MIDDLE_BUTTON || (e.button === 0 && space.current)
      if (pointers.current.size > 1) dragging.current = null
      else if (panning) dragging.current = e.pointerId
      setMultiTouch(pointers.current.size > 1)
      if (panning || pointers.current.size > 1) {
        e.preventDefault() // no autoscroll on the middle button
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const before = pointers.current.get(e.pointerId)
      if (!before) return
      const now = fraction(e)
      const [a0, b0] = [...pointers.current.values()]
      pointers.current.set(e.pointerId, now)
      if (pointers.current.size > 1) {
        const [a1, b1] = [...pointers.current.values()]
        moved.current = true
        update((v) => pinch(v, a0!, b0!, a1!, b1!, frame))
      } else if (dragging.current === e.pointerId) {
        moved.current = true
        update((v) => panBy(v, now[0] - before[0], now[1] - before[1], frame))
      }
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      pointers.current.delete(e.pointerId)
      setMultiTouch(pointers.current.size > 1)
      if (dragging.current === e.pointerId) dragging.current = null
    },
    onLostPointerCapture: forget,
    // the click that ends a drag must not select what is under the pointer
    onClickCapture(e: { stopPropagation: () => void }) {
      if (!moved.current) return
      moved.current = false
      e.stopPropagation()
    },
  }

  return {
    view,
    panReady: spaceDown,
    setSpace,
    multiTouch,
    /** Blur: forget the space key and any finger that never reported its end. */
    reset: () => {
      setSpace(false)
      forget()
    },
    gestureProps: { ...gestureProps, onPointerCancel: gestureProps.onPointerUp },
    zoomIn: () => update((v) => zoomAt(v, ZOOM_STEP, 0.5, 0.5, frame)),
    zoomOut: () => update((v) => zoomAt(v, 1 / ZOOM_STEP, 0.5, 0.5, frame)),
    pan: (dx: number, dy: number) => update((v) => panBy(v, -dx * KEY_PAN, -dy * KEY_PAN, frame)),
    fitAll: () => setStored(null),
    center: (px: Fraction) => update((v) => centerOn(v, px, frame)),
  }
}
