import { DASH } from './PlanShapes'

const ENTRIES = [
  { tone: 'confirmed', label: 'Confirmed', cls: 'fill-fg stroke-fg' },
  { tone: 'detected', label: 'Detected', cls: 'fill-accent stroke-fg' },
  { tone: 'review', label: 'Needs review', cls: 'fill-warning/10 stroke-warning' },
] as const

/** What the line styles of the plan mean; the same cues as the drawing, so color is not alone. */
export function PlanLegend() {
  return (
    <ul
      aria-label="Line key"
      className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label text-fg-muted"
    >
      {ENTRIES.map((e) => (
        <li key={e.tone} className="flex items-center gap-2">
          <svg aria-hidden="true" width="28" height="12" viewBox="0 0 28 12">
            <rect
              x="1"
              y="1"
              width="26"
              height="10"
              className={e.cls}
              strokeWidth="1.5"
              strokeDasharray={DASH[e.tone]}
            />
          </svg>
          {e.label}
        </li>
      ))}
    </ul>
  )
}
