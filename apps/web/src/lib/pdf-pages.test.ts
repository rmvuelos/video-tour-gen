import { describe, expect, it } from 'vitest'
import { clampPage, MAX_PDF_PAGES, pageLabel, planPageIndex } from './pdf-pages'

describe('MAX_PDF_PAGES', () => {
  it('comes from the shared limits', () => {
    expect(MAX_PDF_PAGES).toBe(50)
  })
})

describe('clampPage', () => {
  it.each([
    [0, 3, 0],
    [2, 3, 2],
    [3, 3, 2],
    [-1, 3, 0],
    [1.7, 3, 1],
    [Number.NaN, 3, 0],
    [5, 0, 0],
  ])('clamps %s of %s pages to %s', (index, count, expected) => {
    expect(clampPage(index, count)).toBe(expected)
  })
})

describe('planPageIndex', () => {
  const local = { local: true, pages: 3, chosen: 1, saved: null }

  it('sends the chosen page of a local PDF with several pages', () => {
    expect(planPageIndex(local)).toBe(1)
  })

  it('clamps a choice beyond the pages', () => {
    expect(planPageIndex({ ...local, chosen: 400 })).toBe(2)
  })

  it('allows any page up to the limit', () => {
    expect(planPageIndex({ ...local, pages: MAX_PDF_PAGES, chosen: MAX_PDF_PAGES - 1 })).toBe(
      MAX_PDF_PAGES - 1,
    )
  })

  it('sends 0 for a one-page PDF, unknown pages or a PDF over the limit', () => {
    expect(planPageIndex({ ...local, pages: 1 })).toBe(0)
    expect(planPageIndex({ ...local, pages: 0, chosen: 2 })).toBe(0)
    expect(planPageIndex({ ...local, pages: MAX_PDF_PAGES + 1, chosen: 2 })).toBe(0)
  })

  it('keeps the page the server already has when there are no local bytes', () => {
    const remote = { local: false, pages: 0, chosen: 0 }
    expect(planPageIndex({ ...remote, saved: 2 })).toBe(2)
    expect(planPageIndex({ ...remote, saved: null })).toBe(0)
  })

  it.each([-1, 1.5, Number.NaN])('ignores a saved page that is not an index (%s)', (saved) => {
    expect(planPageIndex({ local: false, pages: 0, chosen: 0, saved })).toBe(0)
  })
})

describe('pageLabel', () => {
  it('names a page by its position', () => {
    expect(pageLabel(1)).toBe('Page 2')
  })
})
