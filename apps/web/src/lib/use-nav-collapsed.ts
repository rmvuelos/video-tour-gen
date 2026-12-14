import { useSyncExternalStore } from 'react'

type Cached = { width: string; matchMedia: typeof window.matchMedia; list: MediaQueryList }
let cached: Cached | undefined

/**
 * The `--breakpoint-nav` token (index.css) as a media query, created once and reused so every
 * snapshot reads the same list. None until the CSS is loaded. The cache is keyed by the token
 * value and `matchMedia` itself, so a test (or a changed token) that swaps them gets a fresh list.
 */
function query() {
  if (typeof window.matchMedia !== 'function') return undefined
  const width = getComputedStyle(document.documentElement)
    .getPropertyValue('--breakpoint-nav')
    .trim()
  if (!width) return undefined
  if (cached?.width !== width || cached.matchMedia !== window.matchMedia) {
    cached = { width, matchMedia: window.matchMedia, list: window.matchMedia(`(width < ${width})`) }
  }
  return cached.list
}

function subscribe(onChange: () => void) {
  const list = query()
  list?.addEventListener('change', onChange)
  return () => list?.removeEventListener('change', onChange)
}

/** True below the nav breakpoint, where the sidebar becomes a menu (D-28). */
export function useNavCollapsed() {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false,
  )
}
