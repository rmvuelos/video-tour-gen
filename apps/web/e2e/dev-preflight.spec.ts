import { expect, test } from '@playwright/test'

test('/dev/preflight: a room is selected with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  await expect(canvas).toBeVisible()
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  const room = page.getByRole('button', { name: /^Room Salón-cocina/ })
  await expect(room).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(room).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(room).toHaveAttribute('aria-pressed', 'false')
})
