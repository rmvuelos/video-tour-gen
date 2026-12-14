import { expect, test } from '@playwright/test'
import {
  expectButtonTargets,
  expectNoHorizontalScroll,
  SCHEMES,
  WIDTHS,
} from './fixtures/responsive'

test('the sign-in page renders and links to signup', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  const dir = process.env['DESIGN_SHOTS_DIR']
  if (dir) await page.screenshot({ path: `${dir}/login.png` })
  await page.keyboard.press('Tab')
  await expect(page.getByLabel(/Email/)).toBeFocused()
  if (dir) await page.screenshot({ path: `${dir}/login-focus.png` })
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(page.getByRole('heading', { name: 'Create account' })).toBeVisible()
})

// Runs only in `pnpm e2e:stack` (real Supabase, api and worker), which CI runs as the e2e-stack job.
test.describe('against the local Supabase', () => {
  test('@stack signup, protected route, logout and login', async ({ page }) => {
    const email = `e2e-${crypto.randomUUID()}@example.test`
    const password = 'e2e-password-1'
    await page.goto('/signup')
    await page.getByLabel(/Email/).fill(email)
    await page.getByLabel(/Password/).fill(password)
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('heading', { name: 'My projects' })).toBeVisible()

    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)

    await page.getByLabel(/Email/).fill(email)
    await page.getByLabel(/Password/).fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'My projects' })).toBeVisible()
  })
})

for (const scheme of SCHEMES) {
  test.describe(`responsive, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme })
    for (const width of WIDTHS) {
      test(`the sign-in page fits ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/login')
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
        await expectNoHorizontalScroll(page)
        await expectButtonTargets(page)
      })
    }
  })
}
