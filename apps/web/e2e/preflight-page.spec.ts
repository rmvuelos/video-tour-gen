import { expect, test, type Page } from '@playwright/test'
import { mockStep02 } from './fixtures/step02'

// Step 02 on the project page, against the production build with Supabase and the API mocked.
test.skip(!!process.env['E2E_SUPABASE'], 'these specs mock Supabase and the API')

const shotsDir = process.env['DESIGN_SHOTS_DIR']
const SIZES = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]

/** The editor settled for a capture: fonts loaded, nothing hovered. */
async function shot(page: Page, name: string) {
  if (!shotsDir) return
  for (const size of SIZES) {
    await page.setViewportSize(size)
    await page.evaluate(() => document.fonts.ready)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: `${shotsDir}/${name}-${size.width}.png`, fullPage: true })
  }
}

test('asks to start tracing when nothing was analysed, and the first save is revision 0', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const seen = await mockStep02(page, { status: 'ready', draft: null })
  await page.goto('/projects/p1')
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeFocused()
  await expect(
    page.getByText('Start by setting the scale and tracing the outer walls'),
  ).toBeVisible()
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await shot(page, 'preflight-page-empty')
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.getByRole('button', { name: 'Start tracing' }).click()
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeFocused()
  expect(seen.puts).toHaveLength(0)

  const height = page.getByLabel(/^Wall height/)
  await height.fill('2.8')
  await height.press('Enter')
  await expect.poll(() => seen.puts.length, { timeout: 5000 }).toBe(1)
  expect(seen.puts[0]!.revision).toBe(0)
  await expect(page.getByText('All changes saved')).toBeVisible()
  await expect(page.getByText('Draft', { exact: true })).toBeVisible()
})

test('shows the draft over the plan, and says so when it changed in another tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const seen = await mockStep02(page, { save: 'conflict' })
  await page.goto('/projects/p1')
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Room Dormitorio/ })).toBeVisible()
  await shot(page, 'preflight-page-editing')
  await page.setViewportSize({ width: 1280, height: 900 })

  const height = page.getByLabel(/^Wall height/)
  await height.fill('2.8')
  await height.press('Enter')
  await expect(page.getByText('This plan changed in another tab.')).toBeVisible({ timeout: 5000 })
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toBeDisabled()
  await shot(page, 'preflight-page-conflict')
  expect(seen.puts).toHaveLength(1)
})
