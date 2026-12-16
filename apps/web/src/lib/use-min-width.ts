import { useSyncExternalStore } from 'react'

const RETRY_MS = 100 // how often to look for a token whose stylesheet has not arrived yet

const cache = new WeakMap<typeof window.matchMedia, Map<string, MediaQueryList>>()

/**
 * The media query for `width >= token`, created once per token and `matchMedia`, so every snapshot
 * reads the same list without touching the style again. None until the CSS defines the token.
 */
function query(token: string) {
  if (typeof window.matchMedia !== 'function') return undefined
  const lists = cache.get(window.matchMedia) ?? new Map<string, MediaQueryList>()
  cache.set(window.matchMedia, lists)
  const known = lists.get(token)
  if (known) return known
  const width = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  if (!width) return undefined // not cached: the stylesheet may still be loading
  const list = window.matchMedia(`(width >= ${width})`)
  lists.set(token, list)
  return list
}

/** True from the breakpoint token (a `--breakpoint-*` of index.css) upward. */
export function useMinWidth(token: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      let list: MediaQueryList | undefined
      const attach = () => {
        list = query(token)
        list?.addEventListener('change', onChange)
        return list !== undefined
      }
      const retry = attach() ? undefined : setInterval(look, RETRY_MS)
      function look() {
        if (!attach()) return
        clearInterval(retry)
        onChange() // the snapshot was false only because the token was missing
      }
      return () => {
        clearInterval(retry)
        list?.removeEventListener('change', onChange)
      }
    },
    () => query(token)?.matches ?? false,
    () => false,
  )
}
