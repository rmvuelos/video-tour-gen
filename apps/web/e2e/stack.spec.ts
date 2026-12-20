import { expect, test, type Page } from '@playwright/test'
import { makeImage } from './fixtures/make-image'
import { makePdf } from './fixtures/make-pdf'

// Real Supabase, api, worker and redis (`pnpm e2e:stack`): nothing is mocked.
const PROJECT_NAME = 'Stack e2e flat'

/** A GET to the api, fetched inside the browser so the bearer token never reaches Playwright's call log. */
async function apiGet(page: Page, path: string) {
  // Checked here, not at load: the normal e2e loads this file too (and skips the test).
  const apiUrl = process.env['VITE_API_URL']
  if (!apiUrl) throw new Error('VITE_API_URL is missing: run this spec through `pnpm e2e:stack`')
  return page.evaluate(
    async ([api, route]) => {
      const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))
      const token = (
        JSON.parse(localStorage.getItem(key ?? '') ?? '{}') as { access_token?: string }
      ).access_token
      const response = await fetch(`${api}${route}`, {
        headers: { authorization: `Bearer ${token}` },
      })
      return { ok: response.ok, body: (await response.json()) as unknown }
    },
    [apiUrl, path],
  )
}

const listFiles = (page: Page, projectId: string) => apiGet(page, `/projects/${projectId}/files`)

/**
 * A clean ingest passes through `analyzing` (the worker has no model here, so it ends at once) and
 * the project settles in `ready`.
 */
async function expectAnalysisToFinish(page: Page, projectId: string) {
  await expect
    .poll(
      async () => {
        const response = await apiGet(page, `/projects/${projectId}`)
        return (response.body as { status?: string }).status
      },
      { timeout: 60_000 },
    )
    .toBe('ready')
  const job = await apiGet(page, `/projects/${projectId}/jobs/latest?type=analyze`)
  expect(job.ok).toBe(true)
  expect((job.body as { status: string }).status).toBe('done')
}

/** Signs up a fresh user and creates a project; returns its id. */
async function startProject(page: Page) {
  const email = `e2e-${crypto.randomUUID()}@example.test`
  await page.goto('/signup')
  await page.getByLabel(/Email/).fill(email)
  await page.getByLabel(/Password/).fill('e2e-password-1')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'My projects' })).toBeVisible()

  await page.getByLabel(/Project name/).fill(PROJECT_NAME)
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: PROJECT_NAME })).toBeVisible()
  const projectId = new URL(page.url()).pathname.split('/').pop()!

  return projectId
}

test('@stack signs up, uploads a plan page and photos, and the worker leaves them ready', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const projectId = await startProject(page)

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
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeVisible({
    timeout: 120_000,
  })

  await expectAnalysisToFinish(page, projectId)
  const listed = await listFiles(page, projectId)
  expect(listed.ok).toBe(true)
  const { files } = listed.body as {
    files: { kind: string; status: string; page_index: number | null; room_hint: unknown }[]
  }
  expect(files.map((f) => f.status)).toEqual(Array(4).fill('valid'))
  expect(files.map((f) => f.room_hint)).toEqual(Array(4).fill(null)) // no model in the stack
  expect(files.find((f) => f.kind === 'plan')?.page_index).toBe(1)
  expect(files.filter((f) => f.kind === 'photo')).toHaveLength(3)
})

test('@stack replaces a photo the worker rejects and gets to ready', async ({ page }) => {
  test.setTimeout(240_000)
  const projectId = await startProject(page)

  // Passes the client checks (type, size) but is not an image: the worker answers unsupported_type.
  const notAnImage = Buffer.from('this is not a jpeg, only a name and a type that say so')
  const photo = async (name: string, color: string) => ({
    name,
    mimeType: 'image/jpeg',
    buffer: await makeImage(page, 'image/jpeg', color),
  })
  await page
    .locator('input[type=file]')
    .nth(0)
    .setInputFiles({
      name: 'plan.png',
      mimeType: 'image/png',
      buffer: await makeImage(page, 'image/png', '#ccc'),
    })
  await page
    .locator('input[type=file]')
    .nth(1)
    .setInputFiles([
      await photo('a.jpg', '#c33'),
      await photo('b.jpg', '#3c3'),
      { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: notAnImage },
    ])
  await expect(page.getByText(/Uploaded$/)).toHaveCount(4, { timeout: 30_000 })
  await page.getByRole('button', { name: 'Check my files' }).click()

  await expect(page.getByText('1 file needs fixing')).toBeVisible({ timeout: 120_000 })
  await expect(
    page.getByText(
      'broken.jpg: This file type is not supported. Use JPG, PNG, WebP or PDF (plan).',
    ),
  ).toBeVisible()

  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Replace broken.jpg' }).click()
  await (await chooser).setFiles(await photo('fixed.jpg', '#33c'))
  await expect(page.getByRole('listitem', { name: 'fixed.jpg' })).toBeFocused({
    timeout: 30_000,
  })
  await expect(page.getByText(/Uploaded$/)).toHaveCount(4, { timeout: 30_000 })
  await expect(page.getByText('broken.jpg')).toHaveCount(0)

  await page.getByRole('button', { name: 'Check my files' }).click()
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeVisible({
    timeout: 120_000,
  })
  await expectAnalysisToFinish(page, projectId)
})
