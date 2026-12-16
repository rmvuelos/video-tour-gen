type Props = { onZoomIn: () => void; onZoomOut: () => void; onFit: () => void }

const BUTTON =
  'inline-flex h-touch min-w-touch cursor-pointer items-center justify-center rounded-control bg-surface px-3 text-label font-semibold text-fg shadow-card hover:bg-control'

export function ZoomControls({ onZoomIn, onZoomOut, onFit }: Props) {
  return (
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
  )
}
