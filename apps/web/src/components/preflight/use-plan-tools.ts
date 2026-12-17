import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { actions, type EditorAction } from '../../lib/preflight/editor'
import { LIMITS, validateNewRoom, validateNewWall, validateStart } from '../../lib/preflight/limits'
import { placeOpening } from '../../lib/preflight/openings'
import { existingRoomAt, roomPolygonAt } from '../../lib/preflight/regions'
import { snapPoint, type Snap } from '../../lib/preflight/snap'
import { TOOLS, wallThickness, type Tool } from '../../lib/preflight/tools'
import type { View } from '../../lib/preflight/viewport'
import { MIN_REFERENCE_PX } from '../../lib/preflight/scale'
import { mToPx, polygonArea, pxToM } from '../../lib/scene/geometry'
import type { Calibration, Point } from '../../lib/scene/schema'
import type { Size } from '../../lib/use-element-size'
import { usePlanPointer } from './use-plan-pointer'

const SNAP_PX = 10
const HIT_PX = 10
const MIN_AIM_M = 0.05 // dragging less than this from the press does not turn the start
const MIN_STEP_M = 0.05 // a click closer than this to the last corner is the same corner
const DROPPED = { wall: 'Wall finished', scale: 'Segment discarded' } as const

type Draft = { tool: Tool; points: Point[]; hover: Point | null }
export type Preview = { kind: 'wall' | 'room' | 'scale'; points: Point[]; hover: Point | null }

type Options = {
  ref: RefObject<HTMLElement | null>
  view: View
  size: Size
  calibration: Pick<Calibration, 'metersPerPx' | 'originPx'>
  tool: Tool
  onAnnounce: ((text: string) => void) | undefined
  /** The size of the plan image: the Scale tool only takes clicks inside it. */
  bounds?: { w: number; h: number } | undefined
  /** The scale segment is traced: its two ends, in pixels of the plan image. */
  onScaleLine?: ((a: Point, b: Point) => void) | undefined
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/**
 * The Wall and Room tools: clicks on the plan become walls and rooms. What is half drawn lives
 * here, per tool: switching tool, or undoing, throws it away. Walls are made as the corners are
 * clicked, so each wall is its own undo step.
 */
export function usePlanTools({
  ref,
  view,
  size,
  calibration,
  tool,
  onAnnounce,
  onScaleLine,
  bounds,
}: Options) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const { toMetres, toPlanPx, metresPerScreenPx } = usePlanPointer(ref, view, size, calibration)
  const [draft, setDraft] = useState<Draft>({ tool, points: [], hover: null })
  // another tool, another drawing: what was half drawn is dropped (adjusting state while rendering)
  const current = draft.tool === tool ? draft : { tool, points: [], hover: null }
  const [dropped, setDropped] = useState<{ tool: Tool } | null>(null) // new object each time
  if (draft.tool !== tool) {
    setDraft(current)
    if (draft.points.length > 0) setDropped({ tool: draft.tool })
  }
  const { points } = current
  const last = points.at(-1)
  const radiusM = SNAP_PX * metresPerScreenPx
  const say = (text: string) => onAnnounce?.(text)
  const toolLabel = TOOLS.find((t) => t.tool === tool)?.label
  const announce = useRef(onAnnounce)
  useEffect(() => {
    announce.current = onAnnounce
  })
  useEffect(() => {
    if (dropped === null) return
    const what =
      (dropped.tool === 'wall' || dropped.tool === 'scale' ? DROPPED[dropped.tool] : null) ??
      'Outline discarded'
    announce.current?.(`${what}. ${toolLabel} tool`)
  }, [dropped, toolLabel])
  const aiming = useRef<Point | null>(null)
  const set = (next: Point[], hover: Point | null = null) => setDraft({ tool, points: next, hover })

  const snapAt = (e: { clientX: number; clientY: number; altKey: boolean }, from?: Point): Snap =>
    e.altKey || tool === 'scale' // the ends of a length to measure are where they are put
      ? { point: toMetres(e), kind: 'grid' }
      : snapPoint(toMetres(e), scene, from ? { radiusM, from } : { radiusM })

  function wallClick(e: MouseEvent) {
    if (e.detail >= 2) return last ? finishWall() : undefined
    const { point } = snapAt(e, last)
    if (!last) {
      if (point.some((v) => Math.abs(v) > LIMITS.coord)) {
        return say(`Within ${LIMITS.coord} m of the origin`)
      }
      set([point])
      say('Wall started. Click each corner; double-click or Esc to finish.')
      return
    }
    if (dist(point, last) < MIN_STEP_M) return
    const problem = validateNewWall(scene, last, point)
    if (problem) return say(problem)
    dispatch(actions.addWall(last, point, wallThickness(scene, last, point)))
    set([...points, point])
    say(`Wall added, ${dist(point, last).toFixed(2)} m`)
  }

  function finishWall() {
    set([])
    say('Wall finished')
  }

  function closeOutline() {
    const problem = validateNewRoom(scene, points)
    if (problem) return say(problem)
    dispatch(actions.addRoom(points))
    set([])
    say(`Room added, ${polygonArea(points).toFixed(1)} m². Name it in the inspector.`)
  }

  function roomClick(e: MouseEvent) {
    if (points.length === 0 && !e.shiftKey) {
      const polygon = roomPolygonAt(scene, toMetres(e))
      if (!polygon) {
        return say('No closed loop of walls here. Hold Shift and click to draw the outline.')
      }
      if (existingRoomAt(scene, polygon)) return say('That space already is a room')
      const problem = validateNewRoom(scene, polygon)
      if (problem) return say(problem)
      dispatch(actions.addRoom(polygon))
      return say(`Room added, ${polygonArea(polygon).toFixed(1)} m². Name it in the inspector.`)
    }
    if (e.detail >= 2) return points.length > 0 ? closeOutline() : undefined
    const { point } = snapAt(e, last)
    if (points.length >= 3 && dist(point, points[0]!) <= radiusM) return closeOutline()
    if (last && dist(point, last) < MIN_STEP_M) return
    if (points.length >= LIMITS.vertices) return say(`At most ${LIMITS.vertices} corners`)
    set([...points, point])
  }

  function scaleClick(e: MouseEvent) {
    const end = toPlanPx(e)
    if (bounds && (end[0] < 0 || end[1] < 0 || end[0] > bounds.w || end[1] > bounds.h)) {
      return say('Click inside the plan')
    }
    if (!last) {
      set([pxToM(end, calibration)]) // not rounded: the pixel comes back as it was
      return say('Segment started. Click the other end of the length you know.')
    }
    const from = mToPx(last, calibration)
    if (Math.hypot(end[0] - from[0], end[1] - from[1]) < MIN_REFERENCE_PX) {
      return say(`Too short: at least ${MIN_REFERENCE_PX} px. Click farther along.`)
    }
    set([])
    onScaleLine?.(from, end)
    say('Segment traced. Type its length in metres.')
  }

  function openingClick(e: MouseEvent, kind: 'door' | 'window') {
    const placed = placeOpening(scene, toMetres(e), HIT_PX * metresPerScreenPx, kind)
    if (!placed.ok) return say(placed.message)
    dispatch(actions.addOpening(placed.wallId, kind, placed.offsetM))
    say(`${kind === 'door' ? 'Door' : 'Window'} added`)
  }

  const aim = (position: Point, yawDeg: number): EditorAction => ({
    type: 'setTourStart',
    position,
    yawDeg,
  })

  const cancelAiming = useCallback(() => {
    if (!aiming.current) return
    aiming.current = null
    dispatch({ type: 'cancelGesture' })
  }, [dispatch])
  // an aim must not outlive the tool, the plan (the 3D view) nor the window's focus
  useEffect(() => cancelAiming(), [tool, cancelAiming])
  useEffect(() => {
    window.addEventListener('blur', cancelAiming)
    return () => {
      window.removeEventListener('blur', cancelAiming)
      cancelAiming()
    }
  }, [cancelAiming])

  function stopAiming(cancel: boolean) {
    if (cancel) return cancelAiming()
    if (!aiming.current) return
    aiming.current = null
    dispatch({ type: 'endGesture' })
    dispatch({ type: 'select', selection: { kind: 'start', id: 'start' } })
    say(`Tour start set, looking at ${scene.tour.start.yawDeg}°`)
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    if (tool !== 'start' || e.button !== 0 || !e.isPrimary || aiming.current) return
    const { point } = snapAt(e)
    const problem = validateStart(scene, point)
    if (problem) return say(problem)
    aiming.current = point
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dispatch({ type: 'beginGesture' })
    dispatch(aim(point, scene.tour.start.yawDeg))
  }

  function onKeyDown(e: KeyboardEvent): boolean {
    if (aiming.current && e.key === 'Escape') {
      e.preventDefault()
      stopAiming(true)
      return true
    }
    if (points.length === 0 || e.ctrlKey || e.metaKey || e.altKey) return false
    if (e.key === 'Escape') {
      e.preventDefault()
      if (tool === 'wall') finishWall()
      else {
        set([])
        say(
          tool === 'scale'
            ? 'Segment discarded. Open Scale in the inspector to try again.'
            : 'Outline discarded',
        )
      }
      return true
    }
    if (e.key === 'Enter' && tool === 'room') {
      e.preventDefault()
      closeOutline()
      return true
    }
    return false
  }

  const preview: Preview | null =
    points.length > 0 && tool !== 'select'
      ? {
          kind: tool === 'wall' || tool === 'scale' ? tool : 'room',
          points,
          hover: current.hover,
        }
      : null

  return {
    preview,
    onKeyDown,
    /** Undo, tool changes and the like: whatever was half drawn is gone. */
    cancel: () => set([]),
    svgProps: {
      onPointerDown,
      onPointerMove(e: PointerEvent<SVGSVGElement>) {
        const from = aiming.current
        if (from) {
          const q = toMetres(e)
          if (dist(q, from) >= MIN_AIM_M) {
            dispatch(aim(from, (Math.atan2(q[1] - from[1], q[0] - from[0]) * 180) / Math.PI))
          }
        } else if (points.length > 0) set(points, snapAt(e, last).point)
      },
      onPointerUp: () => stopAiming(false),
      onPointerCancel: () => stopAiming(true),
      onLostPointerCapture: () => stopAiming(true),
      onPointerLeave: () => points.length > 0 && set(points),
      // captured: the click draws, it does not also select the wall under it
      onClickCapture(e: MouseEvent<SVGSVGElement>) {
        e.stopPropagation()
        if (tool === 'wall') wallClick(e)
        else if (tool === 'room') roomClick(e)
        else if (tool === 'scale') scaleClick(e)
        else if (tool === 'door' || tool === 'window') openingClick(e, tool)
      },
    },
  }
}
