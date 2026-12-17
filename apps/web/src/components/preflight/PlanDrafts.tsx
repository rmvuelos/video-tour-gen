import type { Snap } from '../../lib/preflight/snap'
import type { Point } from '../../lib/scene/schema'

/** What the snap caught while dragging: a ring on the point, and the 45-degree ray if it was that. */
export function SnapGuide({ snap, px, scale }: { snap: Snap; px: Point; scale: number }) {
  const r = 7 / scale
  return (
    <g data-snap-guide={snap.kind} pointerEvents="none" fill="none">
      <circle
        cx={px[0]}
        cy={px[1]}
        r={r}
        className="stroke-accent"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={px[0]} cy={px[1]} r={r / 3} className="fill-accent" />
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
