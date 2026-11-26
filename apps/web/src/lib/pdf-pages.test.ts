import { describe, expect, it } from 'vitest'
import { clampPage, MAX_PAGES, pageLabel, planPageIndex, visiblePages } from './pdf-pages'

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

describe('visiblePages', () => {
  it('shows every page up to the cap', () => {
    expect(visiblePages(3)).toBe(3)
    expect(visiblePages(MAX_PAGES)).toBe(MAX_PAGES)
  })

  it('caps long documents', () => {
    expect(visiblePages(MAX_PAGES + 70)).toBe(MAX_PAGES)
  })
})

describe('planPageIndex', () => {
  it('sends the chosen page of a local PDF with several pages', () => {
    expect(planPageIndex({ local: true, pages: 3, chosen: 1, saved: null })).toBe(1)
  })

  it('clamps a choice beyond the shown pages', () => {
    expect(planPageIndex({ local: true, pages: 500, chosen: 400, saved: null })).toBe(MAX_PAGES - 1)
  })

  it('sends 0 for a one-page PDF or when the pages are unknown', () => {
    expect(planPageIndex({ local: true, pages: 1, chosen: 0, saved: null })).toBe(0)
    expect(planPageIndex({ local: true, pages: 0, chosen: 2, saved: null })).toBe(0)
  })

  it('keeps the page the server already has when there are no local bytes', () => {
    expect(planPageIndex({ local: false, pages: 0, chosen: 0, saved: 2 })).toBe(2)
    expect(planPageIndex({ local: false, pages: 0, chosen: 0, saved: null })).toBe(0)
  })
})

describe('pageLabel', () => {
  it('names a page by its position', () => {
    expect(pageLabel(1, 3)).toBe('Page 2 of 3')
  })
})
