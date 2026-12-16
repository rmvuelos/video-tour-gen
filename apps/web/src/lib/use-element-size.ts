import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export type Size = { width: number; height: number }

/** The content box of an element, kept current. `fallback` stands in until it is measured (and in jsdom). */
export function useElementSize<T extends Element>(fallback: Size): [RefObject<T | null>, Size] {
  const ref = useRef<T>(null)
  const [size, setSize] = useState(fallback)
  useLayoutEffect(() => {
    const { width, height } = ref.current?.getBoundingClientRect() ?? { width: 0, height: 0 }
    if (width > 0 && height > 0) setSize({ width, height })
  }, [])
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      if (width === 0 || height === 0) return
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
}
