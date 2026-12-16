import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { effectiveCalibration, planDraw } from '../../lib/preflight/plan-draw'
import { itemKey, planItems } from '../../lib/preflight/plan-items'
import { useElementSize } from '../../lib/use-element-size'
import { OpeningShape, PinShape, RoomShape, StartShape, WallShape } from './PlanShapes'

const HELP =
  'Press Tab or the arrow keys to move between rooms, walls and openings, Enter to select one and Escape to clear the selection.'
const FALLBACK_SIZE = { width: 1071, height: 515 } // the Figma canvas, until it is measured

type Props = { planUrl: string | null; widthPx: number; heightPx: number }

/** The plan as an SVG (not a canvas) so every element is reachable and has a name. */
export function PlanCanvas({ planUrl, widthPx, heightPx }: Props) {
  const { state, dispatch } = usePreflight()
  const { scene, selection } = state
  const helpId = useId()
  const [ref, size] = useElementSize<HTMLDivElement>(FALLBACK_SIZE)
  const [focused, setFocused] = useState<string | null>(null)
  const draw = useMemo(
    () => planDraw(scene, effectiveCalibration(scene, heightPx).calibration),
    [scene, heightPx],
  )
  const items = useMemo(() => planItems(scene), [scene])
  const labels = new Map(items.map((i) => [itemKey(i), i.label]))
  // screen pixels per plan pixel: the image is fitted whole ("meet")
  const scale = Math.min(size.width / widthPx, size.height / heightPx)

  const propsFor = (kind: 'wall' | 'opening' | 'room', id: string) => {
    const key = `${kind}:${id}`
    return {
      label: labels.get(key) ?? '',
      selected: selection?.kind === kind && selection.id === id,
      focused: focused === key,
      onSelect: () => dispatch({ type: 'select', selection: { kind, id } }),
      onFocus: () => setFocused(key),
      onBlur: () => setFocused((now) => (now === key ? null : now)),
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      if (selection === null) return
      e.preventDefault()
      dispatch({ type: 'select', selection: null })
      return
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (step === undefined) return
    e.preventDefault()
    const stops = [...e.currentTarget.querySelectorAll<SVGElement>('[data-plan-item]')]
    const at = stops.findIndex((s) => s === document.activeElement)
    const next = at === -1 ? 0 : (at + step + stops.length) % stops.length
    stops[next]?.focus()
  }

  const selectedLabel = selection && labels.get(itemKey(selection))
  return (
    <div>
      <div
        ref={ref}
        role="application"
        aria-label="Floor plan"
        aria-describedby={helpId}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="h-canvas w-full overflow-hidden rounded-card-lg bg-surface"
      >
        <svg
          viewBox={`0 0 ${widthPx} ${heightPx}`}
          className="size-full"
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
            />
          )}
          {draw.rooms.map((room) => (
            <RoomShape key={room.id} room={room} scale={scale} {...propsFor('room', room.id)} />
          ))}
          {draw.walls.map((wall) => (
            <g key={wall.id}>
              <WallShape wall={wall} {...propsFor('wall', wall.id)} />
              {wall.openings.map((opening) => (
                <OpeningShape
                  key={opening.id}
                  opening={opening}
                  {...propsFor('opening', opening.id)}
                />
              ))}
            </g>
          ))}
          {draw.pins.map((pin) => (
            <PinShape key={pin.number} number={pin.number} px={pin.px} scale={scale} />
          ))}
          <StartShape px={draw.start.px} yawDeg={draw.start.yawDeg} scale={scale} />
        </svg>
      </div>
      <p id={helpId} className="mt-2 text-label text-fg-muted">
        {HELP}
      </p>
      <div role="status" className="sr-only">
        {selectedLabel && `Selected: ${selectedLabel}`}
      </div>
    </div>
  )
}
