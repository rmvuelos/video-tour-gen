type Props = {
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
  /** Moves the view by a step: -1 or 1 on each axis. */
  onPan: (dx: number, dy: number) => void
}

const BUTTON =
  'inline-flex h-touch min-w-touch cursor-pointer items-center justify-center rounded-control bg-surface px-3 text-label font-semibold text-fg shadow-card hover:bg-control'

const PAN = [
  { name: 'Pan left', label: '←', step: [-1, 0] },
  { name: 'Pan up', label: '↑', step: [0, -1] },
  { name: 'Pan down', label: '↓', step: [0, 1] },
  { name: 'Pan right', label: '→', step: [1, 0] },
] as const

/** Zoom and move the view with plain clicks, for who cannot drag (WCAG 2.5.7). */
export function ZoomControls({ onZoomIn, onZoomOut, onFit, onPan }: Props) {
  return (
    <div className="flex flex-wrap gap-2">
      <div role="group" aria-label="Zoom" className="flex gap-2">
        <button type="button" aria-label="Zoom in" onClick={onZoomIn} className={BUTTON}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={onZoomOut} className={BUTTON}>
          −
        </button>
        <button type="button" aria-label="Fit plan to view" onClick={onFit} className={BUTTON}>
          Fit
        </button>
      </div>
      <div role="group" aria-label="Move view" className="flex gap-2">
        {PAN.map((p) => (
          <button
            key={p.name}
            type="button"
            aria-label={p.name}
            onClick={() => onPan(p.step[0], p.step[1])}
            className={BUTTON}
          >
            <span aria-hidden="true">{p.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
