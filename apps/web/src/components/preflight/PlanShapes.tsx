import { memo, type KeyboardEvent, type ReactNode } from 'react'
import type { OpeningDraw, PlanDraw, RoomDraw, Tone, WallDraw } from '../../lib/preflight/plan-draw'
import type { Point } from '../../lib/scene/schema'

// Static class names so Tailwind can see them. Ink is confirmed, caramel detected or estimated,
// the warning color is data read with low confidence. Color is never the only cue (WCAG 1.4.1):
// confirmed is a solid fill, detected adds a fine dotted ink outline, review is dashed.
const FILL: Record<Tone, string> = {
  confirmed: 'fill-fg stroke-fg',
  detected: 'fill-accent stroke-accent',
  review: 'fill-warning/10 stroke-warning',
}
const STROKE: Record<Tone, string> = {
  confirmed: 'stroke-fg',
  detected: 'stroke-accent',
  review: 'stroke-warning',
}
export const DASH = { confirmed: undefined, detected: '1 3', review: '6 4' } as const
const NO_SCALE = 'non-scaling-stroke'
const HIT_WIDTH = 24 // screen px (WCAG 2.5.8)
const pts = (points: Point[]) => points.map((p) => p.join(',')).join(' ')

type ItemKind = 'wall' | 'opening' | 'room'

export type ItemProps = {
  id: string
  kind: ItemKind
  label: string
  selected: boolean
  /** The one element in the Tab order (roving tabindex). */
  tabStop: boolean
  onSelect: (kind: ItemKind, id: string) => void
  onFocusItem: (kind: ItemKind, id: string, visible: boolean) => void
  onBlurItem: (kind: ItemKind, id: string) => void
}

function Item({
  id,
  kind,
  label,
  tone,
  selected,
  tabStop,
  onSelect,
  onFocusItem,
  onBlurItem,
  children,
}: ItemProps & { tone: Tone; children: ReactNode }) {
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    onSelect(kind, id)
  }
  return (
    <g
      role="button"
      tabIndex={tabStop ? 0 : -1}
      aria-label={label}
      aria-pressed={selected}
      data-plan-item=""
      data-key={`${kind}:${id}`}
      data-tone={tone}
      className="cursor-pointer outline-none"
      onClick={() => onSelect(kind, id)}
      onKeyDown={onKeyDown}
      onFocus={(e) => onFocusItem(kind, id, focusVisible(e.currentTarget))}
      onBlur={() => onBlurItem(kind, id)}
    >
      {children}
    </g>
  )
}

/** `:focus-visible` where the browser has it; elsewhere every focus counts. */
export function focusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}

const wallPolygons = (wall: WallDraw, props: object = {}) =>
  wall.pieces.map((piece, i) => (
    <polygon key={i} points={pts(piece)} vectorEffect={NO_SCALE} {...props} />
  ))

export const WallShape = memo(function WallShape({
  wall,
  ...item
}: ItemProps & { wall: WallDraw }) {
  const review = wall.tone === 'review'
  return (
    <Item {...item} tone={wall.tone}>
      <line
        x1={wall.axis[0][0]}
        y1={wall.axis[0][1]}
        x2={wall.axis[1][0]}
        y2={wall.axis[1][1]}
        stroke="transparent"
        strokeWidth={HIT_WIDTH}
        vectorEffect={NO_SCALE}
      />
      {wall.pieces.map((piece, i) => (
        <g key={i}>
          <polygon
            data-contrast=""
            points={pts(piece)}
            fill="none"
            className="stroke-surface"
            strokeWidth={4}
            vectorEffect={NO_SCALE}
          />
          <polygon
            points={pts(piece)}
            className={FILL[wall.tone]}
            strokeWidth={review ? 2 : 1}
            strokeDasharray={review ? DASH.review : undefined}
            vectorEffect={NO_SCALE}
          />
          {wall.tone === 'detected' && (
            <polygon
              data-outline="detected"
              points={pts(piece)}
              fill="none"
              className="stroke-fg"
              strokeWidth={1}
              strokeDasharray={DASH.detected}
              vectorEffect={NO_SCALE}
            />
          )}
        </g>
      ))}
    </Item>
  )
})

const openingLines = (opening: OpeningDraw) =>
  opening.lines.map(([a, b], i) => (
    <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} vectorEffect={NO_SCALE} />
  ))

export const OpeningShape = memo(function OpeningShape({
  opening,
  ...item
}: ItemProps & { opening: OpeningDraw }) {
  const lines = openingLines(opening)
  const width = opening.type === 'door' ? 3 : 2
  return (
    <Item {...item} tone={opening.tone}>
      <g className="stroke-surface" strokeWidth={width + 3} data-contrast="">
        {lines}
      </g>
      <g
        className={STROKE[opening.tone]}
        strokeWidth={width}
        strokeDasharray={opening.type === 'opening' ? '3 3' : undefined}
      >
        {lines}
      </g>
      <g stroke="transparent" strokeWidth={HIT_WIDTH}>
        {lines}
      </g>
    </Item>
  )
})

const areaText = (m2: number) => `${Number(m2.toFixed(1))} m²`

export const RoomShape = memo(function RoomShape({
  room,
  scale,
  ...item
}: ItemProps & { room: RoomDraw; scale: number }) {
  const [cx, cy] = room.centroid
  const size = 14 / scale // label text keeps its screen size at any zoom
  return (
    <Item {...item} tone={room.tone}>
      <polygon
        points={pts(room.points)}
        fill={room.fill ?? 'var(--color-accent)'}
        fillOpacity={0.08}
      />
      <text
        x={cx}
        y={cy}
        textAnchor="middle"
        fontSize={size}
        fontWeight={600}
        className="fill-fg stroke-surface"
        strokeWidth={size / 4}
        paintOrder="stroke"
        pointerEvents="none"
      >
        <tspan x={cx}>{room.name}</tspan>
        <tspan x={cx} dy="1.25em" fontWeight={400}>
          {areaText(room.areaM2)}
        </tspan>
      </text>
    </Item>
  )
})

/** Numbered photo pin: dark disc, light digits. */
export const PinShape = memo(function PinShape({
  number,
  px,
  scale,
}: {
  number: number
  px: Point
  scale: number
}) {
  const r = 11 / scale
  return (
    <g role="img" aria-label={`Photo ${number}`} pointerEvents="none">
      <circle
        cx={px[0]}
        cy={px[1]}
        r={r}
        className="fill-action stroke-surface"
        strokeWidth={r / 6}
      />
      <text
        x={px[0]}
        y={px[1]}
        dy="0.35em"
        textAnchor="middle"
        fontSize={r * 1.1}
        fontWeight={600}
        className="fill-fg-on-action"
      >
        {number}
      </text>
    </g>
  )
})

/** Arrow at the tour start; yaw is counter-clockwise from +x, and pixels have y down. */
export function StartShape({ px, yawDeg, scale }: { px: Point; yawDeg: number; scale: number }) {
  return (
    <g
      role="img"
      aria-label="Tour start"
      pointerEvents="none"
      transform={`translate(${px[0]} ${px[1]}) rotate(${-yawDeg}) scale(${1 / scale})`}
    >
      <polygon
        points="16,0 -9,-10 -4,0 -9,10"
        className="fill-accent stroke-surface"
        strokeWidth={2}
        strokeLinejoin="round"
      />
    </g>
  )
}

/** A surface ring under an ink ring, so the outline reads on any wall, room or plan. */
function Halo({ mode, children }: { mode: 'selected' | 'focus' | 'problem'; children: ReactNode }) {
  return (
    <g data-halo={mode} fill="none">
      <g className="stroke-surface" strokeWidth={9}>
        {children}
      </g>
      <g
        className={mode === 'problem' ? 'stroke-danger' : 'stroke-focus'}
        strokeWidth={4}
        strokeDasharray={mode === 'selected' ? undefined : mode === 'focus' ? '5 4' : '2 3'}
      >
        {children}
      </g>
    </g>
  )
}

/** The rings of the selected and the focused element, drawn last so nothing covers them (2.4.11). */
export function HaloLayer({
  draw,
  selected,
  focused,
  problems = [],
}: {
  draw: PlanDraw
  selected: string | null
  focused: string | null
  /** The keys of what the server rejected. */
  problems?: readonly string[] | undefined
}) {
  const geometry = (key: string): ReactNode => {
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
    if (kind === 'room') {
      const room = draw.rooms.find((r) => r.id === id)
      return room && <polygon points={pts(room.points)} vectorEffect={NO_SCALE} />
    }
    if (kind === 'wall') {
      const wall = draw.walls.find((w) => w.id === id)
      return wall && wallPolygons(wall)
    }
    const opening = draw.walls.flatMap((w) => w.openings).find((o) => o.id === id)
    return opening && openingLines(opening)
  }
  return (
    <g data-halo-layer="" pointerEvents="none">
      {problems.map((key) => (
        <Halo key={key} mode="problem">
          {geometry(key)}
        </Halo>
      ))}
      {selected && <Halo mode="selected">{geometry(selected)}</Halo>}
      {focused && <Halo mode="focus">{geometry(focused)}</Halo>}
    </g>
  )
}
