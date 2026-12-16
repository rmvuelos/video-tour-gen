import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { nearestEnd, nearestWall, withoutWall } from '../../lib/preflight/hit'
import { BIG_STEP_M, nudge, removal, STEP_M } from '../../lib/preflight/nudge'
import { snapPoint, type Snap } from '../../lib/preflight/snap'
import { pxToM } from '../../lib/scene/geometry'
import type { Calibration, Point } from '../../lib/scene/schema'
import type { Size } from '../../lib/use-element-size'
import type { View } from '../../lib/preflight/viewport'

const HANDLE_PX = 12 // screen pixels: how close counts as on an end, on a wall, on a snap point
const HIT_PX = 10
const SNAP_PX = 10
const START_PX = 4 // a press that moves less than this is a click, not a drag

type Drag = { id: string; end: 'a' | 'b' | null; from: Point; a: Point; b: Point; moving: boolean }
type Cal = Pick<Calibration, 'metersPerPx' | 'originPx'>

// y is up in the plane: ArrowUp is +y
const ARROWS: Record<string, readonly [number, number, string]> = {
  ArrowRight: [1, 0, 'right'],
  ArrowLeft: [-1, 0, 'left'],
  ArrowUp: [0, 1, 'up'],
  ArrowDown: [0, -1, 'down'],
}
const KIND_NAME = { wall: 'Wall', opening: 'Opening', room: 'Room', start: 'Tour start' } as const
const roundMm = (p: Point): Point => [
  Math.round(p[0] * 1000) / 1000,
  Math.round(p[1] * 1000) / 1000,
]

type Options = {
  ref: RefObject<HTMLElement | null>
  view: View
  size: Size
  calibration: Cal
  /** Pan with space held: the press is the view's, not an edit. */
  panning: boolean
  onAnnounce: ((text: string) => void) | undefined
}

/**
 * Editing on the plan with the Select tool: keys for the selected element (move, delete, undo)
 * and dragging a wall or one of its ends. A drag is one gesture: one undo step, Esc undoes it.
 */
export function usePlanEdit({ ref, view, size, calibration, panning, onAnnounce }: Options) {
  const { state, dispatch } = usePreflight()
  const { scene, selection } = state
  const drag = useRef<Drag | null>(null)
  const swallowClick = useRef(false)
  const [guide, setGuide] = useState<Snap | null>(null)

  const metresPerScreenPx = (view.w / size.width) * calibration.metersPerPx
  const toMetres = (e: { clientX: number; clientY: number }): Point => {
    const rect = ref.current?.getBoundingClientRect()
    const [w, h] = [rect?.width || size.width, rect?.height || size.height]
    const [fx, fy] = [(e.clientX - (rect?.left ?? 0)) / w, (e.clientY - (rect?.top ?? 0)) / h]
    return roundMm(pxToM([view.x + fx * view.w, view.y + fy * view.h], calibration))
  }

  const stop = (cancel: boolean) => {
    if (!drag.current) return
    dispatch({ type: cancel ? 'cancelGesture' : 'endGesture' })
    drag.current = null
    setGuide(null)
  }

  /** True when the key was an editing key and has been dealt with. */
  function onKeyDown(e: KeyboardEvent<HTMLElement>): boolean {
    const key = e.key
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const lower = key.toLowerCase()
      if (lower !== 'z' && lower !== 'y') return false
      e.preventDefault()
      stop(true)
      dispatch({ type: lower === 'y' || e.shiftKey ? 'redo' : 'undo' })
      ref.current?.focus() // the focused element may be gone after the step
      return true
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return false
    if (key === 'Escape' && drag.current) {
      e.preventDefault()
      stop(true)
      return true
    }
    if (key === 'Delete' || key === 'Backspace') {
      const removed = removal(selection)
      if (!removed) return false
      e.preventDefault()
      dispatch(removed.action)
      onAnnounce?.(`${removed.name} deleted`)
      ref.current?.focus()
      return true
    }
    const arrow = ARROWS[key]
    const name = selection && KIND_NAME[selection.kind as keyof typeof KIND_NAME]
    if (!arrow || !name) return false
    e.preventDefault()
    const step = e.shiftKey ? BIG_STEP_M : STEP_M
    const action = nudge(scene, selection, arrow[0] * step, arrow[1] * step)
    if (!action) {
      onAnnounce?.(`${name} can't move that way`)
      return true
    }
    dispatch(action)
    onAnnounce?.(`${name} moved ${arrow[2]} ${Math.round(step * 100)} cm`)
    return true
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    swallowClick.current = false
    if (drag.current) return stop(true) // a second finger
    if (e.button !== 0 || !e.isPrimary || panning) return
    const p = toMetres(e)
    const selected =
      selection?.kind === 'wall' ? scene.levels[0]!.walls.find((w) => w.id === selection.id) : null
    const end = selected ? nearestEnd(selected, p, HANDLE_PX * metresPerScreenPx) : null
    const wall = end ? selected : nearestWall(scene, p, HIT_PX * metresPerScreenPx)?.wall
    if (!wall) return
    drag.current = { id: wall.id, end, from: p, a: wall.a, b: wall.b, moving: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dispatch({ type: 'beginGesture' })
    dispatch({ type: 'select', selection: { kind: 'wall', id: wall.id } })
  }

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current
    if (!d) return
    const p = toMetres(e)
    if (!d.moving && Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < START_PX * metresPerScreenPx)
      return
    d.moving = true
    swallowClick.current = true
    const rest = withoutWall(scene, d.id)
    const radiusM = SNAP_PX * metresPerScreenPx
    const snap = (point: Point, from?: Point): Snap =>
      e.altKey
        ? { point: roundMm(point), kind: 'grid' }
        : snapPoint(point, rest, from ? { radiusM, from } : { radiusM })
    if (d.end) {
      const s = snap(p, d.end === 'a' ? d.b : d.a)
      dispatch({ type: 'moveWallEnd', id: d.id, end: d.end, to: s.point })
      setGuide(s.kind === 'grid' ? null : s)
      return
    }
    const s = snap([d.a[0] + p[0] - d.from[0], d.a[1] + p[1] - d.from[1]])
    const [dx, dy] = [s.point[0] - d.a[0], s.point[1] - d.a[1]]
    dispatch({
      type: 'moveWall',
      id: d.id,
      a: roundMm([d.a[0] + dx, d.a[1] + dy]),
      b: roundMm([d.b[0] + dx, d.b[1] + dy]),
    })
    setGuide(s.kind === 'grid' ? null : s)
  }

  return {
    onKeyDown,
    guide,
    svgProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: () => stop(false),
      onPointerCancel: () => stop(true),
      onLostPointerCapture: () => stop(true),
      // the click that ends a drag must not clear the selection
      onClickCapture(e: { stopPropagation: () => void }) {
        if (!swallowClick.current) return
        swallowClick.current = false
        e.stopPropagation()
      },
    },
  }
}
