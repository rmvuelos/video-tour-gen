import type { KeyboardEvent, ReactNode } from 'react'
import type { OpeningDraw, RoomDraw, Tone, WallDraw } from '../../lib/preflight/plan-draw'
import type { Point } from '../../lib/scene/schema'

// Static class names so Tailwind can see them. Ink is confirmed, caramel detected or estimated,
// the warning color is data read with low confidence.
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
const NO_SCALE = 'non-scaling-stroke'
const DASH = '6 4'
const HIT_WIDTH = 16 // screen px, so a thin wall is easy to hit
const pts = (points: Point[]) => points.map((p) => p.join(',')).join(' ')

export type ItemProps = {
  label: string
  selected: boolean
  focused: boolean
  onSelect: () => void
  onFocus: () => void
  onBlur: () => void
}

/** A surface ring under an ink ring, so the outline reads on any wall, room or plan. */
function Halo({ mode, children }: { mode: 'selected' | 'focus'; children: ReactNode }) {
  return (
    <g data-halo={mode} fill="none" pointerEvents="none">
      <g className="stroke-surface" strokeWidth={9}>
        {children}
      </g>
      <g
        className="stroke-focus"
        strokeWidth={4}
        strokeDasharray={mode === 'focus' ? '5 4' : undefined}
      >
        {children}
      </g>
    </g>
  )
}

function Item({
  label,
  tone,
  selected,
  focused,
  onSelect,
  onFocus,
  onBlur,
  halo,
  children,
}: ItemProps & { tone?: Tone; halo: ReactNode; children: ReactNode }) {
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    onSelect()
  }
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      data-plan-item=""
      data-tone={tone}
      className="cursor-pointer outline-none"
      onClick={onSelect}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {children}
      {selected && <Halo mode="selected">{halo}</Halo>}
      {focused && <Halo mode="focus">{halo}</Halo>}
    </g>
  )
}

export function WallShape({ wall, ...item }: ItemProps & { wall: WallDraw }) {
  const review = wall.tone === 'review'
  const outline = wall.pieces.map((piece, i) => (
    <polygon key={i} points={pts(piece)} vectorEffect={NO_SCALE} />
  ))
  return (
    <Item {...item} tone={wall.tone} halo={outline}>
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
        <polygon
          key={i}
          points={pts(piece)}
          className={FILL[wall.tone]}
          strokeWidth={review ? 2 : 1}
          strokeDasharray={review ? DASH : undefined}
          vectorEffect={NO_SCALE}
        />
      ))}
    </Item>
  )
}

export function OpeningShape({ opening, ...item }: ItemProps & { opening: OpeningDraw }) {
  const lines = opening.lines.map(([a, b], i) => (
    <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} vectorEffect={NO_SCALE} />
  ))
  return (
    <Item {...item} tone={opening.tone} halo={lines}>
      <g
        className={STROKE[opening.tone]}
        strokeWidth={opening.type === 'door' ? 3 : 2}
        strokeDasharray={opening.type === 'opening' ? '3 3' : undefined}
      >
        {lines}
      </g>
      <g stroke="transparent" strokeWidth={HIT_WIDTH}>
        {lines}
      </g>
    </Item>
  )
}

const areaText = (m2: number) => `${Number(m2.toFixed(1))} m²`

export function RoomShape({ room, scale, ...item }: ItemProps & { room: RoomDraw; scale: number }) {
  const polygon = <polygon points={pts(room.points)} vectorEffect={NO_SCALE} />
  const [cx, cy] = room.centroid
  const size = 14 / scale // label text keeps its screen size at any zoom
  return (
    <Item {...item} halo={polygon}>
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
}

/** Numbered photo pin: dark disc, light digits. */
export function PinShape({ number, px, scale }: { number: number; px: Point; scale: number }) {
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
}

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
