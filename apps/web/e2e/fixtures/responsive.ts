import { expect, type Page } from '@playwright/test'

/** D-28: phones, a tablet and the nav breakpoint (--breakpoint-nav, 64rem = 1024 px). */
export const WIDTHS = [320, 375, 768, 1024] as const
export const SCHEMES = ['light', 'dark'] as const
const NAV_BREAKPOINT = 1024

export async function expectNoHorizontalScroll(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
}

/** WCAG 2.5.8: every visible button is at least 24 x 24 px. */
export async function expectButtonTargets(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button')]
      .map((b) => ({ name: b.textContent || b.ariaLabel, box: b.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 24 || box.height < 24))
      .map(({ name }) => name),
  )
  expect(small).toEqual([])
}

/** Below the breakpoint the sidebar is behind the menu button; from it, always there. */
export async function expectNavFor(page: Page, width: number) {
  const nav = page.getByRole('navigation', { name: 'Main' })
  const menu = page.getByRole('button', { name: 'Open menu' })
  if (width < NAV_BREAKPOINT) {
    await expect(nav).toHaveCount(0)
    await menu.click()
    await expect(page.getByRole('dialog', { name: 'Main menu' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeFocused()
  } else {
    await expect(nav).toBeVisible()
    await expect(menu).toHaveCount(0)
  }
}
