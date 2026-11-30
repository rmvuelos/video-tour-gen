import { useCallback, useEffect, useRef } from 'react'

// Signed thumbnail URLs live 15 min: after a long absence they are probably dead.
export const RESIGN_AFTER_MS = 10 * 60_000
// A failing thumbnail lists the files again, at most once per this gap (no loops).
export const MIN_GAP_MS = 30_000

/**
 * Re-signs thumbnail URLs by calling `refresh` (which lists the files again) when the tab comes
 * back after RESIGN_AFTER_MS, or when a thumbnail fails to load. Returns the failure callback.
 */
export function useResign(refresh: () => void): () => void {
  const last = useRef(0)
  const hiddenAt = useRef<number | null>(null)
  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  })

  const run = useCallback(() => {
    last.current = Date.now()
    refreshRef.current()
  }, [])

  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now()
        return
      }
      const away = hiddenAt.current === null ? 0 : Date.now() - hiddenAt.current
      hiddenAt.current = null
      if (away > RESIGN_AFTER_MS) run()
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [run])

  return useCallback(() => {
    if (Date.now() - last.current >= MIN_GAP_MS) run()
  }, [run])
}
