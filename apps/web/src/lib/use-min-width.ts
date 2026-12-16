import { useSyncExternalStore } from 'react'

const cache = new WeakMap<typeof window.matchMedia, Map<string, MediaQueryList>>()

/** The media query for `width >= token`, created once per token and `matchMedia`, so every snapshot reads the same list. None until the CSS defines the token. */
function query(token: string) {
  if (typeof window.matchMedia !== 'function') return undefined
  const width = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  if (!width) return undefined
  const lists = cache.get(window.matchMedia) ?? new Map<string, MediaQueryList>()
  cache.set(window.matchMedia, lists)
  const key = `${token}:${width}`
  const list = lists.get(key) ?? window.matchMedia(`(width >= ${width})`)
  lists.set(key, list)
  return list
}

/** True from the breakpoint token (a `--breakpoint-*` of index.css) upward. */
export function useMinWidth(token: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = query(token)
      list?.addEventListener('change', onChange)
      return () => list?.removeEventListener('change', onChange)
    },
    () => query(token)?.matches ?? false,
    () => false,
  )
}
