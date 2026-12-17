import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import image from '../../assets/icons/image.svg'
import door from '../../assets/icons/door.svg'
import room from '../../assets/icons/room.svg'
import scale from '../../assets/icons/scale.svg'
import select from '../../assets/icons/select.svg'
import start from '../../assets/icons/start.svg'
import wall from '../../assets/icons/wall.svg'
import windowIcon from '../../assets/icons/window.svg'
import { TOOLS, toolForKey, type Tool } from '../../lib/preflight/tools'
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

const TOOL_ICONS: Record<Tool, string> = {
  select,
  wall,
  door,
  window: windowIcon,
  room,
  scale,
  start,
}

const ARROW_STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 }

/**
 * One icon button per tool (gate §3.2). Its letter works with the focus on the bar too. The bar is
 * a single Tab stop (the tool in use, or where the focus was left); the arrows move along it.
 */
export function ToolBar({
  tool,
  onTool,
  tools = TOOLS.map((t) => t.tool),
  disabled = false,
}: {
  tool: Tool
  onTool: (tool: Tool) => void
  /** The tools on the bar, in order; all of them by default. */
  tools?: readonly Tool[]
  disabled?: boolean
}) {
  const helpId = useId()
  // Esc hides the tooltips until the pointer leaves or the focus moves (WCAG 1.4.13)
  const [tipsOff, setTipsOff] = useState(false)
  const [lastFocused, setLastFocused] = useState<Tool | null>(null)
  const shown = TOOLS.filter((t) => tools.includes(t.tool))
  const stop = [lastFocused, tool].find((t) => shown.some((s) => s.tool === t)) ?? shown[0]?.tool
  const move = (e: KeyboardEvent<HTMLElement>, to: number) => {
    e.preventDefault()
    e.currentTarget.querySelectorAll<HTMLElement>('button')[to]?.focus()
  }
  return (
    <div
      role="toolbar"
      aria-label="Tools"
      aria-describedby={helpId}
      className="flex max-w-full flex-wrap items-center gap-1 rounded-[19px] bg-surface p-1 shadow-card"
      onPointerLeave={() => setTipsOff(false)}
      onFocus={() => setTipsOff(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setTipsOff(true)
        const at = shown.findIndex((t) => t.tool === lastFocused)
        const step = ARROW_STEP[e.key]
        if (step && at !== -1) return move(e, (at + step + shown.length) % shown.length)
        if (e.key === 'Home') return move(e, 0)
        if (e.key === 'End') return move(e, shown.length - 1)
        if (disabled) return
        const asked = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ? null : toolForKey(e.key)
        if (!asked || !tools.includes(asked)) return
        e.preventDefault()
        onTool(asked)
      }}
    >
      <span id={helpId} className="sr-only">
        {`Shortcuts: ${shown.map((t) => `${t.key.toUpperCase()} ${t.label}`).join(', ')}`}
      </span>
      {shown.map((t) => (
        <button
          key={t.tool}
          type="button"
          aria-label={t.label}
          aria-pressed={tool === t.tool}
          aria-keyshortcuts={t.key.toUpperCase()}
          // aria-disabled, not disabled: a tool that had the focus when the editor locked keeps it
          aria-disabled={disabled || undefined}
          tabIndex={t.tool === stop ? 0 : -1}
          onFocus={() => setLastFocused(t.tool)}
          onClick={() => !disabled && onTool(t.tool)}
          className={`group relative flex min-h-10 min-w-10 cursor-pointer items-center aria-disabled:cursor-not-allowed aria-disabled:opacity-(--opacity-disabled) justify-center rounded-pill ${tool === t.tool ? 'bg-action text-fg-on-action' : 'text-fg-muted hover:bg-control'}`}
        >
          <Icon src={TOOL_ICONS[t.tool]} size="sm" />
          <span
            data-tooltip=""
            aria-hidden="true"
            className={`absolute top-full left-1/2 z-20 hidden -translate-x-1/2 pt-2 ${tipsOff ? '' : 'group-hover:block group-focus-visible:block'}`}
          >
            <span className="block rounded-control bg-action px-2 py-1 text-caption whitespace-nowrap text-fg-on-action">
              {`${t.label} (${t.key.toUpperCase()})`}
            </span>
          </span>
        </button>
      ))}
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
