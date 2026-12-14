import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import x from '../../assets/icons/x.svg'
import { Icon } from './Icon'

type Props = {
  id: string
  label: string
  onClose: () => void
  /** Gets the focus back on close (the menu button). */
  returnFocus: RefObject<HTMLElement | null>
  /** Gets it instead when the first one is gone (the viewport grew and the button left). */
  fallbackFocus: RefObject<HTMLElement | null>
  children: ReactNode
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'

/**
 * Modal panel from the left edge. The caller makes the rest of the page `inert`; the panel takes
 * the focus on open, keeps Tab inside, blocks the page scroll, closes with Escape (unless
 * something inside already used it), the scrim or its button, and returns the focus on unmount.
 * The close button sits in a fixed header, so it never scrolls away with the menu.
 */
export function Drawer({ id, label, onClose, returnFocus, fallbackFocus, children }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    close.current?.focus()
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
    const stops = panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE)
    const [first, last] = [stops?.[0], stops?.[stops.length - 1]]
    const edge = e.shiftKey ? first : last
    if (document.activeElement !== edge) return
    e.preventDefault()
    ;(e.shiftKey ? last : first)?.focus()
  }

  return (
    <>
      <div data-drawer-scrim="" onClick={onClose} className="fixed inset-0 z-20 bg-scrim" />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="fixed inset-y-0 left-0 z-30 flex w-sidebar max-w-full flex-col border-r border-field-border bg-surface shadow-card"
      >
        <div className="flex shrink-0 justify-end p-2">
          <button
            ref={close}
            type="button"
            aria-label="Close menu"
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
