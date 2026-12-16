import { expect, test } from '@playwright/test'

const room = (page: import('@playwright/test').Page) =>
  page.getByRole('button', { name: /^Room Dormitorio/ })

test('/dev/preflight: a room is selected with the keyboard and the inspector shows it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  await expect(canvas).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Scene' })).toBeVisible()
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(room(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(room(page)).toHaveAttribute('aria-pressed', 'true')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await expect(inspector.getByRole('heading', { name: 'Room' })).toBeVisible()
  await expect(inspector.getByText('Dormitorio', { exact: true })).toBeVisible()
  await expect(inspector.getByText('7.2 m²')).toBeVisible()
  // Esc on the canvas clears it and the inspector goes back to the scene
  await room(page).focus()
  await page.keyboard.press('Escape')
  await expect(room(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(inspector.getByRole('heading', { name: 'Scene' })).toBeVisible()
})

test('/dev/preflight: the zoom buttons change the view and Fit brings it back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const svg = page.getByRole('application', { name: 'Floor plan' }).locator('svg').first()
  const box = () => svg.getAttribute('viewBox')
  const initial = await box()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  expect(await box()).not.toBe(initial)
  await page.getByRole('button', { name: 'Fit plan to view' }).click()
  expect(await box()).toBe(initial)
})

test('/dev/preflight: below 1280 the inspector opens from Details', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto('/dev/preflight')
  await expect(page.getByRole('region', { name: 'Inspector' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Details' }).click()
  await expect(page.getByRole('dialog', { name: 'Details' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
