import { useSyncExternalStore } from 'react'

/** The `--breakpoint-nav` token (index.css) as a media query; none until the CSS is loaded. */
function query() {
  const width = getComputedStyle(document.documentElement)
    .getPropertyValue('--breakpoint-nav')
    .trim()
  return width && typeof window.matchMedia === 'function'
    ? window.matchMedia(`(width < ${width})`)
    : undefined
}

function subscribe(onChange: () => void) {
  const list = query()
  list?.addEventListener('change', onChange)
  return () => list?.removeEventListener('change', onChange)
}

/** True below the nav breakpoint, where the sidebar becomes a menu (D-28). */
export function useNavCollapsed() {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false)
}
