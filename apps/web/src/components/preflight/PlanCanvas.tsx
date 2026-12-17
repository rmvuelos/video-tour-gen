import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { effectiveCalibration, planDraw } from '../../lib/preflight/plan-draw'
import { itemKey, planItems } from '../../lib/preflight/plan-items'
import { TOOL_HELP, toolForKey, type Tool } from '../../lib/preflight/tools'
import { mToPx } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { useElementSize } from '../../lib/use-element-size'
import { PlanLegend } from './PlanLegend'
import { DraftPreview, SnapGuide, WallHandles } from './PlanDrafts'
import { ChipRow } from './PlanOverlays'
import { PlanRuler } from './PlanRuler'
import {
  HaloLayer,
  focusVisible,
  OpeningShape,
  PinShape,
  RoomShape,
  StartShape,
  WallShape,
  type ItemProps,
} from './PlanShapes'
import { usePlanEdit } from './use-plan-edit'
import { usePlanTools } from './use-plan-tools'
import { usePlanView } from './use-plan-view'
import { ZoomControls } from './ZoomControls'

const HELP =
  'Arrow keys move between elements; Enter selects; Esc clears. With an element selected and focused, the arrow keys move it 5 cm (Shift 50 cm); Delete removes it and Esc deselects it, after which the arrows walk the elements again. Ctrl+Z undoes, Ctrl+Shift+Z redoes. Zoom + − 0 or Ctrl+wheel, pan Alt+arrows.'
const EDGE_PX = 8 // an element closer than this to the edge of the canvas counts as hidden
const CONTROLS_BAND_PX = 80 // the strip along the bottom that the controls and chips cover
const FALLBACK_SIZE = { width: 1071, height: 515 } // the Figma canvas, until it is measured

type Props = {
  planUrl: string | null
  widthPx: number
  heightPx: number
  /** Brings a point (metres) to the middle of the view; a new `nonce` asks again. */
  reveal?: { point: Point; nonce: number } | null
  /** Status chips for the bottom corners; the zoom controls sit between them. */
  chips?: { left: ReactNode; right: ReactNode }
  /** Told to the role=status region of the editor. */
  onAnnounce?: (text: string) => void
  /** The tool in use, and how a key asks for another. */
  tool?: Tool
  onTool?: (tool: Tool) => void
  /** The Scale tool traced its segment: the ends, in pixels of the plan image. */
  onScaleLine?: (a: Point, b: Point) => void
  /** The keys (`kind:id`) of what the server rejected: ringed, and named so. */
  problems?: readonly string[] | undefined
  /** The plan image did not load (its signed URL may have expired). */
  onPlanError?: (() => void) | undefined
}

/** The plan as an SVG (not a canvas) so every element is reachable and has a name. */
export function PlanCanvas({
  planUrl,
  widthPx,
  heightPx,
  reveal = null,
  chips,
  onAnnounce,
  tool = 'select',
  onTool,
  onScaleLine,
  problems,
  onPlanError,
}: Props) {
  const { state, dispatch } = usePreflight()
  const { scene, selection } = state
  const helpId = useId()
  const [ref, size] = useElementSize<HTMLDivElement>(FALLBACK_SIZE)
  const [focused, setFocused] = useState<{ key: string; visible: boolean } | null>(null)
  const [tabStop, setTabStop] = useState<string | null>(null)
  const calibration = useMemo(
    () => effectiveCalibration(scene, heightPx).calibration,
    [scene, heightPx],
  )
  const draw = useMemo(() => planDraw(scene, calibration), [scene, calibration])
  const items = useMemo(() => planItems(scene), [scene])
  const selectedWall =
    selection?.kind === 'wall' ? draw.walls.find((w) => w.id === selection.id) : undefined
  const labels = new Map(items.map((i) => [itemKey(i), i.label]))
  const content = useMemo(() => ({ w: widthPx, h: heightPx }), [widthPx, heightPx])
  const nav = usePlanView(ref, content, size)
  const { view } = nav
  const handled = useRef<number | null>(null)
  const { center } = nav
  useEffect(() => {
    if (!reveal || handled.current === reveal.nonce) return
    handled.current = reveal.nonce
    center(mToPx(reveal.point, calibration))
  }, [reveal, center, calibration])
  const scale = size.width / view.w // screen pixels per plan pixel
  const tools = usePlanTools({
    ref,
    view,
    size,
    calibration,
    tool,
    onAnnounce,
    onScaleLine,
    bounds: content,
  })
  const edit = usePlanEdit({
    ref,
    view,
    size,
    calibration,
    panning: nav.panReady,
    tool,
    onAnnounce,
  })

  const onSelect = useCallback<ItemProps['onSelect']>(
    (kind, id) => {
      dispatch({ type: 'select', selection: { kind, id } })
      const label = items.find((i) => itemKey(i) === `${kind}:${id}`)?.label
      if (label) {
        onAnnounce?.(
          `${label.split(',')[0]} selected. Arrows move it 5 cm, Shift 50 cm, Esc to deselect`,
        )
      }
    },
    [dispatch, items, onAnnounce],
  )
  const onFocusItem = useCallback<ItemProps['onFocusItem']>((kind, id, visible) => {
    setFocused({ key: `${kind}:${id}`, visible })
    setTabStop(`${kind}:${id}`)
  }, [])
  const onBlurItem = useCallback<ItemProps['onBlurItem']>(
    (kind, id) => setFocused((now) => (now?.key === `${kind}:${id}` ? null : now)),
    [],
  )
  // roving tabindex: the element that last had the focus, or else the first one
  const stops = items.filter((i) => i.kind !== 'photo' && i.kind !== 'start')
  const stopKey = stops.some((i) => itemKey(i) === tabStop)
    ? tabStop
    : stops[0] && itemKey(stops[0])
  const tone = (t: string) =>
    t === 'review' ? ', needs review' : t === 'confirmed' ? ', confirmed' : ', detected'
  const propsFor = (kind: 'wall' | 'opening' | 'room', id: string, t: string): ItemProps => {
    const key = `${kind}:${id}`
    return {
      id,
      kind,
      label: `${labels.get(key) ?? ''}${tone(t)}${problems?.includes(key) ? ', has a problem' : ''}`,
      selected: selection?.kind === kind && selection.id === id,
      tabStop: stopKey === key,
      onSelect,
      onFocusItem,
      onBlurItem,
    }
  }

  /** A focused element must not sit under the controls or past the edge (WCAG 2.4.11). */
  function onFocus(e: FocusEvent<HTMLDivElement>) {
    const target = e.target as Element
    if (!target.hasAttribute('data-plan-item') || !focusVisible(target)) return
    const box = e.currentTarget.getBoundingClientRect()
    const r = target.getBoundingClientRect()
    const hidden =
      r.left < box.left + EDGE_PX ||
      r.right > box.right - EDGE_PX ||
      r.top < box.top + EDGE_PX ||
      r.bottom > box.bottom - CONTROLS_BAND_PX
    if (!hidden || !box.width || !box.height) return
    const [fx, fy] = [
      ((r.left + r.right) / 2 - box.left) / box.width,
      ((r.top + r.bottom) / 2 - box.top) / box.height,
    ]
    nav.center([view.x + fx * view.w, view.y + fy * view.h])
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as Element
    const onCanvas = target === e.currentTarget
    if (!onCanvas && !target.hasAttribute('data-plan-item')) return
    if (tools.onKeyDown(e)) return
    if (edit.onKeyDown(e)) {
      if (e.ctrlKey || e.metaKey) tools.cancel() // undo and redo drop what was half drawn
      return
    }
    const asked = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ? null : toolForKey(e.key)
    if (asked) {
      e.preventDefault()
      return onTool?.(asked)
    }
    if (e.ctrlKey || e.metaKey) return // browser shortcuts such as Ctrl+0 and Ctrl+plus
    if (e.key === ' ') {
      e.preventDefault() // no page scroll
      nav.setSpace(true)
      return
    }
    const zoom = {
      '+': nav.zoomIn,
      '=': nav.zoomIn,
      '-': nav.zoomOut,
      _: nav.zoomOut,
      '0': nav.fitAll,
    }[e.key]
    if (zoom) {
      e.preventDefault()
      return zoom()
    }
    if (e.key === 'Escape') {
      if (selection === null) return
      e.preventDefault()
      dispatch({ type: 'select', selection: null })
      return
    }
    const arrow = {
      ArrowRight: [1, 0],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowUp: [0, -1],
    }[e.key]
    if (!arrow) return
    e.preventDefault()
    if (e.altKey) return nav.pan(arrow[0]!, arrow[1]!)
    const step = arrow[0]! + arrow[1]!
    const stops = [...e.currentTarget.querySelectorAll<SVGElement>('[data-plan-item]')]
    const at = stops.findIndex((s) => s === document.activeElement)
    const next = at === -1 ? 0 : (at + step + stops.length) % stops.length
    stops[next]?.focus()
  }

  return (
    <div>
      <div className="relative">
        <div
          ref={ref}
          role="application"
          aria-label="Floor plan"
          aria-describedby={helpId}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          onKeyUp={(e) => e.key === ' ' && nav.setSpace(false)}
          onBlur={nav.reset}
          {...nav.gestureProps}
          // on a phone the box takes the shape of the plan instead of a tall empty one
          style={{ '--plan-aspect': `${widthPx} / ${heightPx}` } as CSSProperties}
          className={`relative h-canvas max-sm:h-auto max-sm:aspect-(--plan-aspect) max-sm:max-h-canvas-sm max-sm:min-h-64 w-full ${nav.multiTouch ? 'touch-none' : 'touch-pan-y'} overflow-hidden rounded-card-lg bg-surface ${nav.panReady ? 'cursor-grab' : tool === 'select' ? '' : 'cursor-crosshair'}`}
        >
          <svg
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            className="size-full"
            {...(tool === 'select' ? edit.svgProps : tools.svgProps)}
            onClick={(e) => {
              if (e.target === e.currentTarget || (e.target as Element).tagName === 'image') {
                dispatch({ type: 'select', selection: null })
              }
            }}
          >
            {planUrl && (
              <image
                href={planUrl}
                x={0}
                y={0}
                width={widthPx}
                height={heightPx}
                opacity={0.6}
                preserveAspectRatio="xMidYMid meet"
                onError={onPlanError}
              />
            )}
            <StartShape px={draw.start.px} yawDeg={draw.start.yawDeg} scale={scale} />
            {draw.rooms.map((room) => (
              <RoomShape
                key={room.id}
                room={room}
                scale={scale}
                {...propsFor('room', room.id, room.tone)}
              />
            ))}
            {draw.walls.map((wall) => (
              <g key={wall.id}>
                <WallShape wall={wall} {...propsFor('wall', wall.id, wall.tone)} />
                {wall.openings.map((opening) => (
                  <OpeningShape
                    key={opening.id}
                    opening={opening}
                    {...propsFor('opening', opening.id, opening.tone)}
                  />
                ))}
              </g>
            ))}
            {draw.pins.map((pin) => (
              <PinShape key={pin.number} number={pin.number} px={pin.px} scale={scale} />
            ))}
            {selectedWall && <WallHandles ends={selectedWall.axis} scale={scale} />}
            {tools.preview && (
              <DraftPreview preview={tools.preview} calibration={calibration} scale={scale} />
            )}
            {edit.guide && (
              <SnapGuide
                snap={edit.guide}
                px={mToPx(edit.guide.point, calibration)}
                scale={scale}
              />
            )}
            <HaloLayer
              draw={draw}
              selected={selection ? itemKey(selection) : null}
              focused={focused?.visible ? focused.key : null}
              problems={problems}
            />
          </svg>
          <PlanRuler metersPerPx={calibration.metersPerPx} scale={scale} />
        </div>
        <ChipRow left={chips?.left} right={chips?.right} />
      </div>
      <div className="mt-3">
        <ZoomControls
          onZoomIn={nav.zoomIn}
          onZoomOut={nav.zoomOut}
          onFit={nav.fitAll}
          onPan={nav.pan}
        />
      </div>
      <PlanLegend />
      <p id={helpId} className="mt-2 text-label text-fg-muted">
        {`${HELP} ${TOOL_HELP[tool]}`.trim()}
      </p>
    </div>
  )
}
