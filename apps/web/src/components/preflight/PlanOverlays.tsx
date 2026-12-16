import type { ReactNode } from 'react'
import image from '../../assets/icons/image.svg'
import select from '../../assets/icons/select.svg'
import { Eyebrow } from '../ui/Eyebrow'
import { Icon } from '../ui/Icon'

const CHIP =
  'flex min-h-[59px] items-center gap-3 rounded-panel bg-surface px-[18px] text-nav font-semibold text-fg shadow-card max-sm:min-h-10 max-sm:px-3 max-sm:text-label'

export function ReviewChip({ count }: { count: number }) {
  const text =
    count === 0 ? 'Nothing to review' : `${count} ${count === 1 ? 'item' : 'items'} to review`
  return (
    <p className={CHIP}>
      <span
        aria-hidden="true"
        data-dot=""
        className={`size-3 rounded-pill ${count === 0 ? 'bg-success' : 'bg-warning'}`}
      />
      {text}
    </p>
  )
}

export function PhotosChip({ assigned, total }: { assigned: number; total: number }) {
  return (
    <p className={CHIP}>
      <Icon src={image} className="text-icon-muted" />
      {`${assigned} / ${total} photos assigned`}
    </p>
  )
}

/** Only Select until the drawing tools land: it shows the active tool, it does nothing yet. */
export function ToolBar() {
  return (
    <div
      role="toolbar"
      aria-label="Tools"
      className="flex h-10 items-center rounded-[19px] bg-surface px-1 shadow-card"
    >
      <button
        type="button"
        aria-pressed="true"
        aria-disabled="true"
        className="flex h-8 cursor-pointer items-center gap-2 rounded-pill bg-selected px-3 text-fg-muted"
      >
        <Icon src={select} size="sm" />
        <Eyebrow>Select</Eyebrow>
      </button>
    </div>
  )
}

export type ViewMode = 'plan' | '3d'
const VIEWS: readonly { mode: ViewMode; label: string }[] = [
  { mode: 'plan', label: 'Plan' },
  { mode: '3d', label: '3D preview' },
]

export function ViewToggle({
  mode,
  onChange,
}: {
  mode: ViewMode
  onChange: (mode: ViewMode) => void
}) {
  return (
    <div role="group" aria-label="View" className="flex rounded-pill bg-surface p-0.5 shadow-card">
      {VIEWS.map((v) => (
        <button
          key={v.mode}
          type="button"
          aria-pressed={mode === v.mode}
          onClick={() => onChange(v.mode)}
          className={`min-h-9 cursor-pointer rounded-pill px-4 text-label font-medium ${mode === v.mode ? 'bg-action text-fg-on-action' : 'text-fg hover:bg-control'}`}
        >
          {v.label}
        </button>
      ))}
    </div>
  )
}

/** The bottom edge of the canvas: a chip in each corner and, between them, the zoom controls. */
export function ChipRow({
  left,
  right,
  children,
}: {
  left: ReactNode
  right: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="pointer-events-none absolute inset-x-6 bottom-6 flex flex-wrap items-end justify-between gap-3 max-sm:pointer-events-auto max-sm:static max-sm:mt-3 [&>*]:pointer-events-auto">
      {left}
      {children}
      {right}
    </div>
  )
}
