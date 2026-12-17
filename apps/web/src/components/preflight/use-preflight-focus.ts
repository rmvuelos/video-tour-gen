import { useEffect, useState, type RefObject } from 'react'

/** Where the focus goes after the step moves it on purpose: the plan, or what Show selected. */
export function usePreflightFocus(wrap: RefObject<HTMLElement | null>) {
  const [toPlan, setToPlan] = useState(0)
  const [toSelected, setToSelected] = useState(0)
  useEffect(() => {
    if (toPlan > 0) wrap.current?.querySelector<HTMLElement>('[role="application"]')?.focus()
  }, [toPlan, wrap])
  useEffect(() => {
    if (toSelected > 0) {
      wrap.current
        ?.querySelector<SVGElement>('[data-plan-item][aria-pressed="true"]')
        ?.focus({ preventScroll: true })
    }
  }, [toSelected, wrap])
  return {
    focusPlan: () => setToPlan((n) => n + 1),
    focusSelected: () => setToSelected((n) => n + 1),
  }
}
