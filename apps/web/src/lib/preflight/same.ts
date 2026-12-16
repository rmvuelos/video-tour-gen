/** Structural equality for JSON-like data (key order does not matter). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [keysA, keysB] = [Object.keys(a), Object.keys(b)]
  return (
    keysA.length === keysB.length &&
    keysA.every(
      (key) =>
        key in b &&
        deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  )
}

/** The same object when every patched field already holds that value: no-ops stay no-ops. */
export const merge = <T extends object>(obj: T, patch: Partial<T>): T =>
  (Object.keys(patch) as (keyof T)[]).every((key) => deepEqual(obj[key], patch[key]))
    ? obj
    : { ...obj, ...patch }
