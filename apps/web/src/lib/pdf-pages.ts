/** Thumbnails shown for one PDF; longer documents are cut here (a plan is a few pages). */
export const MAX_PAGES = 30

export const clampPage = (index: number, count: number): number =>
  Number.isFinite(index) ? Math.max(0, Math.min(Math.trunc(index), count - 1, MAX_PAGES - 1)) : 0

export const visiblePages = (count: number): number => Math.min(count, MAX_PAGES)

export const pageLabel = (index: number, count: number): string => `Page ${index + 1} of ${count}`

/**
 * The `plan_page_index` to send. A local PDF with several pages sends the chosen one; without
 * local bytes the page the server already has is kept (sending 0 would overwrite it).
 */
export function planPageIndex(p: {
  local: boolean
  pages: number
  chosen: number
  saved: number | null
}): number {
  if (!p.local) return p.saved ?? 0
  return p.pages > 1 ? clampPage(p.chosen, visiblePages(p.pages)) : 0
}
