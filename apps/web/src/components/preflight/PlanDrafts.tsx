import type { Snap } from '../../lib/preflight/snap'
import { mToPx } from '../../lib/scene/geometry'
import type { Calibration, Point } from '../../lib/scene/schema'
import type { Preview } from './use-plan-tools'

/** What the snap caught while dragging: a ring on the point, and the 45-degree ray if it was that. */
export function SnapGuide({ snap, px, scale }: { snap: Snap; px: Point; scale: number }) {
  const r = 7 / scale
  return (
    <g data-snap-guide={snap.kind} pointerEvents="none" fill="none">
      {/* the focus colour on a surface outline reads on a light plan and on a dark one */}
      {[
        ['stroke-surface', 5],
        ['stroke-focus', 2],
      ].map(([className, width]) => (
        <circle
          key={className}
          cx={px[0]}
          cy={px[1]}
          r={r}
          className={className as string}
          strokeWidth={width as number}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <circle cx={px[0]} cy={px[1]} r={r / 3} className="fill-focus" />
    </g>
  )
}

/** The two ends of the selected wall: round grips, there for the pointer (the keys use the inspector). */
export function WallHandles({ ends, scale }: { ends: [Point, Point]; scale: number }) {
  const r = 6 / scale
  return (
    <g pointerEvents="none">
      {ends.map((p, i) => (
        <circle
          key={i}
          data-handle=""
          cx={p[0]}
          cy={p[1]}
          r={r}
          className="fill-surface stroke-focus"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  )
}

/** The wall being drawn: from the last corner to the pointer, with its length. Px in, px out. */
function WallPreview({
  from,
  to,
  lengthM,
  scale,
}: {
  from: Point
  to: Point | null
  lengthM: number
  scale: number
}) {
  const size = 14 / scale // the text keeps its screen size at any zoom
  // at the pointer end, off to the upper side: the middle of a long wall is where the room labels are
  const [dx, dy] = to ? [to[0] - from[0], to[1] - from[1]] : [0, 0]
  const length = Math.hypot(dx, dy) || 1
  const side = dx < 0 ? 1 : -1
  const at: Point = to
    ? [
        to[0] + (dx * (12 / scale)) / length + (side * -dy * (20 / scale)) / length,
        to[1] + (dy * (12 / scale)) / length + (side * dx * (20 / scale)) / length,
      ]
    : from
  return (
    <g data-preview="wall" pointerEvents="none" fill="none">
      <circle cx={from[0]} cy={from[1]} r={4 / scale} className="fill-focus" />
      {to && (
        <>
          <PreviewLine from={from} to={to} />
          <text
            x={at[0]}
            y={at[1]}
            dominantBaseline="middle"
            textAnchor="middle"
            fontSize={size}
            fontWeight={600}
            className="fill-fg stroke-surface"
            strokeWidth={size / 4}
            paintOrder="stroke"
          >
            {`${lengthM.toFixed(2)} m`}
          </text>
        </>
      )}
    </g>
  )
}

function PreviewLine({ from, to }: { from: Point; to: Point }) {
  const line = {
    x1: from[0],
    y1: from[1],
    x2: to[0],
    y2: to[1],
    vectorEffect: 'non-scaling-stroke',
  }
  return (
    <>
      <line {...line} className="stroke-surface" strokeWidth={5} />
      <line {...line} className="stroke-focus" strokeWidth={2} strokeDasharray="6 4" />
    </>
  )
}

/** The length being traced for the scale: its two ends and the dashed line between them. */
function ScalePreview({ from, to, scale }: { from: Point; to: Point | null; scale: number }) {
  return (
    <g data-preview="scale" pointerEvents="none" fill="none">
      {to && <PreviewLine from={from} to={to} />}
      {[from, ...(to ? [to] : [])].map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r={4 / scale} className="fill-focus" />
      ))}
    </g>
  )
}

/** The outline being drawn by hand: its edges, the segment to the pointer and the first corner. */
function RoomPreview({ points, to, scale }: { points: Point[]; to: Point | null; scale: number }) {
  const path = [...points, ...(to ? [to] : [])]
  return (
    <g data-preview="room" pointerEvents="none" fill="none">
      {path.slice(1).map((p, i) => (
        <PreviewLine key={i} from={path[i]!} to={p} />
      ))}
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p[0]}
          cy={p[1]}
          r={(i === 0 ? 6 : 4) / scale}
          className={i === 0 ? 'fill-accent stroke-focus' : 'fill-focus'}
          strokeWidth={i === 0 ? 2 : 0}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  )
}

/** The drawing in progress of the Wall or Room tool. */
export function DraftPreview({
  preview,
  calibration,
  scale,
}: {
  preview: Preview
  calibration: Pick<Calibration, 'metersPerPx' | 'originPx'>
  scale: number
}) {
  const points = preview.points.map((p) => mToPx(p, calibration))
  const to = preview.hover && mToPx(preview.hover, calibration)
  if (preview.kind === 'room') return <RoomPreview points={points} to={to} scale={scale} />
  if (preview.kind === 'scale') return <ScalePreview from={points[0]!} to={to} scale={scale} />
  const last = preview.points.at(-1)!
  const lengthM = preview.hover
    ? Math.hypot(preview.hover[0] - last[0], preview.hover[1] - last[1])
    : 0
  return <WallPreview from={points.at(-1)!} to={to} lengthM={lengthM} scale={scale} />
}
