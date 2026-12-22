import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import x from '../../assets/icons/x.svg'
import { Icon } from './Icon'

type Props = {
  id: string
  label: string
  /** Id of the heading that names the dialog; it is used instead of `label` when given. */
  labelledBy?: string
  /** Edge it comes from; the left one is the main menu. */
  side?: keyof typeof SIDES
  /** Accessible name of the close button. */
  closeLabel?: string
  onClose: () => void
  /** Gets the focus back on close (the menu button). */
  returnFocus: RefObject<HTMLElement | null>
  /** Gets it instead when the first one is gone (the viewport grew and the button left). */
  fallbackFocus: RefObject<HTMLElement | null>
  children: ReactNode
}

const SIDES = {
  // 17rem: with larger text the menu grows with it (up to the screen) instead of cutting its content
  left: 'inset-y-0 left-0 w-[max(var(--spacing-sidebar),17rem)] max-w-full border-r',
  right: 'inset-y-0 right-0 w-summary max-w-full border-l',
  bottom: 'inset-x-0 bottom-0 max-h-[85vh] rounded-t-card-lg border-t',
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'

/**
 * Modal panel from an edge (the left one by default). The caller makes the rest of the page `inert`; the panel takes
 * the focus on open, keeps Tab inside, blocks the page scroll, closes with Escape (unless
 * something inside already used it), the scrim or its button, and returns the focus on unmount.
 * The close button sits in a fixed header, so it never scrolls away with the menu.
 */
export function Drawer({
  id,
  label,
  labelledBy,
  side = 'left',
  closeLabel = 'Close menu',
  onClose,
  returnFocus,
  fallbackFocus,
  children,
}: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // what asks for it (the field the person came to fill), else the close button
    const wanted = panel.current?.querySelector<HTMLElement>('[data-autofocus]')
    ;(wanted ?? close.current)?.focus()
    // Both nodes outlive the drawer; the first one may leave the DOM before it closes.
    const [opener, fallback] = [returnFocus.current, fallbackFocus.current]
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      ;(opener?.isConnected ? opener : fallback)?.focus()
    }
  }, [returnFocus, fallbackFocus])

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented) return onClose()
    if (e.key !== 'Tab') return
    // what is `hidden` (a tab panel that is not showing) cannot take the focus: it is no edge
    const stops = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
      (el) => !el.closest('[hidden]'),
    )
    const [first, last] = [stops[0], stops.at(-1)]
    const edge = e.shiftKey ? first : last
    if (document.activeElement !== edge) return
    e.preventDefault()
    ;(e.shiftKey ? last : first)?.focus()
  }

  return (
    <>
      <div data-drawer-scrim="" onClick={onClose} className="fixed inset-0 z-40 bg-scrim" />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal="true"
        {...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': label })}
        data-side={side}
        onKeyDown={onKeyDown}
        className={`fixed z-50 flex flex-col border-field-border bg-surface shadow-card ${SIDES[side]}`}
      >
        <div className="flex shrink-0 justify-end p-2">
          <button
            ref={close}
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            className="inline-flex size-touch cursor-pointer items-center justify-center rounded-control text-fg hover:bg-control"
          >
            <Icon src={x} />
          </button>
        </div>
        <div
          data-drawer-body=""
          className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        >
          {children}
        </div>
      </div>
    </>
  )
}
