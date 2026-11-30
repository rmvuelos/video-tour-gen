import limits from '../../../../shared/input-limits.json'

/** Longest PDF the server accepts (shared/input-limits.json); a longer one is rejected. */
export const MAX_PDF_PAGES = limits.floorPlan.maxPdfPages

export const clampPage = (index: number, count: number): number =>
  Number.isFinite(index) ? Math.max(0, Math.min(Math.trunc(index), count - 1)) : 0

export const pageLabel = (index: number): string => `Page ${index + 1}`

/**
 * The `plan_page_index` to send. A local PDF within the limit and with several pages sends the
 * chosen one; without local bytes the page the server already has is kept (sending 0 would
 * overwrite it) if it is a valid index.
 */
export function planPageIndex(p: {
  local: boolean
  pages: number
  chosen: number
  saved: number | null
}): number {
  if (!p.local) return p.saved !== null && Number.isInteger(p.saved) && p.saved >= 0 ? p.saved : 0
  return p.pages > 1 && p.pages <= MAX_PDF_PAGES ? clampPage(p.chosen, p.pages) : 0
}
