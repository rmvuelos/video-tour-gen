import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { actions } from '../../lib/preflight/editor'
import { LIMITS, validateNewRoom, validateNewWall } from '../../lib/preflight/limits'
import { existingRoomAt, roomPolygonAt } from '../../lib/preflight/regions'
import { snapPoint, type Snap } from '../../lib/preflight/snap'
import { TOOLS, wallThickness, type Tool } from '../../lib/preflight/tools'
import type { View } from '../../lib/preflight/viewport'
import { polygonArea } from '../../lib/scene/geometry'
import type { Calibration, Point } from '../../lib/scene/schema'
import type { Size } from '../../lib/use-element-size'
import { usePlanPointer } from './use-plan-pointer'

const SNAP_PX = 10
const MIN_STEP_M = 0.05 // a click closer than this to the last corner is the same corner

type Draft = { tool: Tool; points: Point[]; hover: Point | null }
export type Preview = { kind: 'wall' | 'room'; points: Point[]; hover: Point | null }

type Options = {
  ref: RefObject<HTMLElement | null>
  view: View
  size: Size
  calibration: Pick<Calibration, 'metersPerPx' | 'originPx'>
  tool: Tool
  onAnnounce: ((text: string) => void) | undefined
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/**
 * The Wall and Room tools: clicks on the plan become walls and rooms. What is half drawn lives
 * here, per tool: switching tool, or undoing, throws it away. Walls are made as the corners are
 * clicked, so each wall is its own undo step.
 */
export function usePlanTools({ ref, view, size, calibration, tool, onAnnounce }: Options) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const { toMetres, metresPerScreenPx } = usePlanPointer(ref, view, size, calibration)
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
    const what = dropped.tool === 'wall' ? 'Wall finished' : 'Outline discarded'
    announce.current?.(`${what}. ${toolLabel} tool`)
  }, [dropped, toolLabel])
  const set = (next: Point[], hover: Point | null = null) => setDraft({ tool, points: next, hover })

  const snapAt = (e: { clientX: number; clientY: number; altKey: boolean }, from?: Point): Snap =>
    e.altKey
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

  function onKeyDown(e: KeyboardEvent): boolean {
    if (points.length === 0 || e.ctrlKey || e.metaKey || e.altKey) return false
    if (e.key === 'Escape') {
      e.preventDefault()
      if (tool === 'wall') finishWall()
      else {
        set([])
        say('Outline discarded')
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
          kind: tool === 'wall' ? 'wall' : 'room',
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
      onPointerMove(e: PointerEvent<SVGSVGElement>) {
        if (points.length > 0) set(points, snapAt(e, last).point)
      },
      onPointerLeave: () => points.length > 0 && set(points),
      // captured: the click draws, it does not also select the wall under it
      onClickCapture(e: MouseEvent<SVGSVGElement>) {
        e.stopPropagation()
        if (tool === 'wall') wallClick(e)
        else roomClick(e)
      },
    },
  }
}
