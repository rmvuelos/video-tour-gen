import { expect, test, type Page } from '@playwright/test'
import { makeImage } from './fixtures/make-image'
import { makePdf } from './fixtures/make-pdf'

// Real Supabase, api, worker and redis (`pnpm e2e:stack`): nothing is mocked.
const PROJECT_NAME = 'Stack e2e flat'

/** The access token supabase-js keeps in localStorage after signing up. */
async function accessToken(page: Page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))
    return (JSON.parse(localStorage.getItem(key ?? '') ?? '{}') as { access_token?: string })
      .access_token
  })
}

test('@stack signs up, uploads a plan page and photos, and the worker leaves them ready', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const email = `e2e-${Date.now()}@example.test`
  await page.goto('/signup')
  await page.getByLabel(/Email/).fill(email)
  await page.getByLabel(/Password/).fill('e2e-password-1')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'My projects' })).toBeVisible()

  await page.getByLabel(/Project name/).fill(PROJECT_NAME)
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: PROJECT_NAME })).toBeVisible()
  const projectId = page.url().split('/').pop()

  await page
    .locator('input[type=file]')
    .nth(0)
    .setInputFiles({
      name: 'plan.pdf',
      mimeType: 'application/pdf',
      buffer: makePdf([60, 120, 180]),
    })
  await page.getByRole('radio', { name: 'Page 2' }).click()
  await page
    .locator('input[type=file]')
    .nth(1)
    .setInputFiles([
      { name: 'a.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png', '#c33') },
      {
        name: 'b.jpg',
        mimeType: 'image/jpeg',
        buffer: await makeImage(page, 'image/jpeg', '#3c3'),
      },
      {
        name: 'c.jpg',
        mimeType: 'image/jpeg',
        buffer: await makeImage(page, 'image/jpeg', '#33c'),
      },
    ])
  await expect(page.getByText(/Uploaded$/)).toHaveCount(4, { timeout: 30_000 })

  await page.getByRole('button', { name: 'Check my files' }).click()
  await expect(page.getByRole('heading', { name: 'Your files are ready' })).toBeVisible({
    timeout: 120_000,
  })

  const response = await page.request.get(
    `${process.env['VITE_API_URL']}/projects/${projectId}/files`,
    { headers: { authorization: `Bearer ${await accessToken(page)}` } },
  )
  expect(response.ok()).toBe(true)
  const { files } = (await response.json()) as {
    files: { kind: string; status: string; page_index: number | null }[]
  }
  expect(files.map((f) => f.status)).toEqual(Array(4).fill('valid'))
  expect(files.find((f) => f.kind === 'plan')?.page_index).toBe(1)
  expect(files.filter((f) => f.kind === 'photo')).toHaveLength(3)
})
