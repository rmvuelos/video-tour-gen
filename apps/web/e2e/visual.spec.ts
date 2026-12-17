import { expect, test, type Page } from '@playwright/test'
import { makePng } from './fixtures/make-png'
import { cleanFlatJson, mockStep02 } from './fixtures/step02'

// Visual regression of the main screens, light and dark, at 1920x1080. Tagged @visual: the normal
// e2e skips them; `pnpm e2e:visual` renders them in the pinned Linux container (see
// scripts/e2e-visual.mjs). The API and Supabase are mocked in the browser with fixed data.
const SUPABASE_URL = 'http://127.0.0.1:55421'
const API = 'http://127.0.0.1:58000'
const SESSION_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}
const SESSION = {
  access_token: 'e2e-access-token',
  refresh_token: 'e2e-refresh-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: 4_000_000_000,
  user: { id: 'u1', email: 'adri.martin@example.test', aud: 'authenticated' },
}

test.skip(!!process.env['E2E_SUPABASE'], 'these specs mock Supabase and the API')

type Row = {
  id: string
  kind: 'plan' | 'photo'
  filename: string
  size: number
  mime: string
  status: string
  error_code: string | null
  page_index: number | null
  thumb_url: string | null
}

const NAME = 'Arles bedroom'
const CREATED = '2026-11-20T10:00:00Z'
const COLORS: [number, number, number][] = [
  [200, 140, 80],
  [90, 140, 180],
  [120, 170, 110],
  [190, 110, 130],
]
const FILES = [
  ['plan.png', 'plan'],
  ['living-room.png', 'photo'],
  ['kitchen.png', 'photo'],
  ['bedroom.png', 'photo'],
] as const

const thumbUrl = (id: string) => `${SUPABASE_URL}/storage/v1/object/sign/thumbs/${id}/t.jpg?token=t`
const readyRows = (): Row[] =>
  FILES.map(([filename, kind], i) => ({
    id: `f${i + 1}`,
    kind,
    filename,
    size: 1_500_000 + i * 400_000,
    mime: 'image/png',
    status: 'valid',
    error_code: null,
    page_index: null,
    thumb_url: thumbUrl(`f${i + 1}`),
  }))

type Backend = {
  status?: 'draft' | 'ingesting' | 'ready'
  /** Files the GET answers with (ready and processing screens). */
  rows?: Row[]
  /** How many of those files the running job has checked. */
  checked?: number
}

/** A fixed backend: the project, its files and a job that never advances. */
async function mockBackend(page: Page, { status = 'draft', rows = [], checked = 0 }: Backend = {}) {
  await page.addInitScript(
    ([key, session]) => localStorage.setItem(key as string, JSON.stringify(session)),
    [SESSION_KEY, SESSION],
  )
  const registered: Row[] = []
  await page.route(`${SUPABASE_URL}/storage/**`, (route) => {
    const { pathname } = new URL(route.request().url())
    const m = /\/sign\/thumbs\/f(\d)\//.exec(pathname)
    if (m) {
      return route.fulfill({
        status: 200,
        headers: CORS,
        contentType: 'image/png',
        body: makePng(112, COLORS[Number(m[1]) - 1]!),
      })
    }
    return route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 200,
      headers: CORS,
    })
  })
  await page.route(`${API}/**`, (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const method = request.method()
    const json = (code: number, body?: object) =>
      route.fulfill({
        status: code,
        headers: CORS,
        ...(body && { contentType: 'application/json', body: JSON.stringify(body) }),
      })
    if (method === 'OPTIONS') return json(204)
    if (pathname === '/projects' && method === 'GET') {
      const names = [NAME, 'Loft in Lyon', 'Garden flat']
      const statuses = ['ready', 'needs_fix', 'draft']
      return json(200, {
        items: names.map((name, i) => ({
          id: `p${i + 1}`,
          name,
          status: statuses[i],
          created_at: `2026-11-${20 - i}T10:00:00Z`,
        })),
        limit: 20,
        offset: 0,
      })
    }
    if (pathname === '/projects/p1' && method === 'GET') {
      return json(200, {
        id: 'p1',
        name: NAME,
        status,
        area_m2: null,
        description: null,
        created_at: CREATED,
      })
    }
    if (pathname === '/projects/p1/files' && method === 'GET') {
      return json(200, { files: rows.length ? rows : registered })
    }
    if (pathname === '/projects/p1/files' && method === 'POST') {
      const { files } = request.postDataJSON() as { files: Omit<Row, 'id' | 'status'>[] }
      const targets = files.map((f) => {
        const id = `f${registered.length + 1}`
        registered.push({
          ...f,
          id,
          status: 'pending',
          error_code: null,
          page_index: null,
          thumb_url: null,
        })
        const upload_url = `${SUPABASE_URL}/storage/v1/object/upload/sign/originals/${id}`
        return { file_id: id, kind: f.kind, mime: f.mime, upload_url, headers: {} }
      })
      return json(201, { files: targets })
    }
    if (pathname === '/projects/p1/jobs/latest') {
      return json(200, {
        id: 'j1',
        project_id: 'p1',
        status: 'running',
        error_code: null,
        attempts: 1,
        stale: false,
        files: rows.map((r, i) => ({
          id: r.id,
          kind: r.kind,
          status: i < checked ? 'valid' : 'uploaded',
          error_code: null,
        })),
      })
    }
    return json(404, { error: { code: 'not_found', message: 'Not found.' } })
  })
}

/** Settled: fonts loaded, nothing hovered or focused; animations are disabled by the capture. */
async function shot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(page).toHaveScreenshot(`${name}.png`, {
    animations: 'disabled',
    maxDiffPixelRatio: 0.002,
  })
}

const png = (name: string, i: number) => ({
  name,
  mimeType: 'image/png',
  buffer: makePng(112, COLORS[i]!),
})

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`@visual ${scheme} theme`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 1920, height: 1080 } })

    test(`login (${scheme})`, async ({ page }) => {
      await page.goto('/login')
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      await shot(page, `login-${scheme}`)
    })

    test(`projects (${scheme})`, async ({ page }) => {
      await mockBackend(page)
      await page.goto('/projects')
      await expect(page.getByRole('link', { name: 'Garden flat' })).toBeVisible()
      await shot(page, `projects-${scheme}`)
    })

    test(`uploader empty (${scheme})`, async ({ page }) => {
      await mockBackend(page)
      await page.goto('/projects/p1')
      await expect(page.getByText('0 of 2 required sources')).toBeVisible()
      await shot(page, `uploader-empty-${scheme}`)
    })

    test(`uploader with files (${scheme})`, async ({ page }) => {
      await mockBackend(page)
      await page.goto('/projects/p1')
      await page.locator('input[type=file]').nth(0).setInputFiles(png('plan.png', 0))
      await page
        .locator('input[type=file]')
        .nth(1)
        .setInputFiles(
          ['living-room.png', 'kitchen.png', 'bedroom.png'].map((n, i) => png(n, i + 1)),
        )
      await expect(page.getByText(/Uploaded$/)).toHaveCount(4)
      await shot(page, `uploader-files-${scheme}`)
    })

    test(`processing (${scheme})`, async ({ page }) => {
      await mockBackend(page, { status: 'ingesting', rows: readyRows(), checked: 2 })
      await page.goto('/projects/p1')
      await expect(page.getByText('2 of 4 files checked')).toBeVisible()
      await shot(page, `processing-${scheme}`)
    })

    test(`pre-flight step (${scheme})`, async ({ page }) => {
      await mockStep02(page)
      await page.goto('/projects/p1')
      await expect(page.getByRole('button', { name: /^Room Dormitorio/ })).toBeVisible()
      await expect(page.getByText('4 items to review').first()).toBeVisible()
      await shot(page, `preflight-${scheme}`)
    })

    test(`pre-flight step approved (${scheme})`, async ({ page }) => {
      await mockStep02(page, { status: 'approved', draft: cleanFlatJson() })
      await page.goto('/projects/p1')
      await expect(page.getByText('Approved · v1')).toBeVisible()
      await shot(page, `preflight-approved-${scheme}`)
    })
  })
}
