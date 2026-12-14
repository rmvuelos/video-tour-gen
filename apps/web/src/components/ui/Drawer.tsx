import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import x from '../../assets/icons/x.svg'
import { Icon } from './Icon'

type Props = { id: string; label: string; onClose: () => void; children: ReactNode }

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]'

/**
 * Modal panel from the left edge. The caller makes the rest of the page `inert`; the panel takes
 * the focus on open, keeps Tab inside, closes with Escape, the scrim or its button, and gives the
 * focus back to what had it (the menu button) when it unmounts.
 */
export function Drawer({ id, label, onClose, children }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const opener = document.activeElement
    close.current?.focus()
    return () => {
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function trap(e: KeyboardEvent) {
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
        onKeyDown={trap}
        className="fixed inset-y-0 left-0 z-30 flex w-sidebar max-w-full flex-col overflow-y-auto bg-surface shadow-card"
      >
        <button
          ref={close}
          type="button"
          aria-label="Close menu"
          onClick={onClose}
          className="absolute top-2 right-2 inline-flex size-touch cursor-pointer items-center justify-center rounded-control text-fg hover:bg-control"
        >
          <Icon src={x} />
        </button>
        {children}
      </div>
    </>
  )
}
