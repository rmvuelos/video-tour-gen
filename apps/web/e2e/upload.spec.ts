import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { makePdf } from './fixtures/make-pdf'
import { makePng } from './fixtures/make-png'
import {
  expectButtonTargets,
  expectNavFor,
  expectNoHorizontalScroll,
  SCHEMES,
  WIDTHS,
} from './fixtures/responsive'

// Same approach as projects.spec.ts: the API, Supabase auth and the signed-URL storage PUT are
// mocked in the browser (the e2e job runs neither), against the production build.
const SUPABASE_URL = 'http://127.0.0.1:55421'
const API = 'http://127.0.0.1:58000'
const APP = `http://127.0.0.1:${process.env['E2E_PORT'] ?? 4173}` // the preview server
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

const shotsDir = process.env['DESIGN_SHOTS_DIR']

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

type Options = {
  /** How the ingest ends: the job is `done` and the project becomes this. */
  outcome?: 'ready' | 'needs_fix'
  /** Where the signed URLs point; the default is a path on the mocked Supabase origin. */
  uploadBase?: string
  /** The delete of a file answers 500, so a replace cannot go through. */
  deleteFails?: boolean
  /** The worker never beats: jobs/latest says `running` and `stale` until the ingest is retried. */
  stuck?: boolean
  /** The project name (the upload screen shows it in the overview card). */
  name?: string
}

/** A tiny stateful backend: the files registered, the project status and the ingest job. */
async function mockBackend(
  page: Page,
  {
    outcome = 'ready',
    uploadBase,
    name = 'Arles bedroom',
    stuck = false,
    deleteFails = false,
  }: Options = {},
) {
  await page.addInitScript(
    ([key, session]) => localStorage.setItem(key as string, JSON.stringify(session)),
    [SESSION_KEY, SESSION],
  )
  const rows: Row[] = []
  const seen = { registered: 0, registers: 0, submits: 0, submit: undefined as unknown, polls: 0 }
  let status = 'draft'
  let retried = false
  const project = () => ({
    id: 'p1',
    name,
    status,
    area_m2: null,
    description: null,
    created_at: '2026-11-20T10:00:00Z',
  })

  await page.route(`${SUPABASE_URL}/storage/**`, (route) =>
    route.fulfill({ status: route.request().method() === 'OPTIONS' ? 204 : 200, headers: CORS }),
  )
  // Signed thumbnail URLs point at the mocked Supabase origin; a generated image answers them.
  await page.route(`${SUPABASE_URL}/storage/v1/object/sign/thumbs/**`, (route) =>
    route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: THUMB }),
  )
  await page.route(`${API}/**`, async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const json = (code: number, body?: object) =>
      route.fulfill({
        status: code,
        headers: CORS,
        ...(body && { contentType: 'application/json', body: JSON.stringify(body) }),
      })
    const method = request.method()
    if (method === 'OPTIONS') return json(204)
    if (pathname === '/projects/p1' && method === 'GET') return json(200, project())
    if (pathname === '/projects/p1/files' && method === 'GET') return json(200, { files: rows })
    if (pathname === '/projects/p1/files' && method === 'POST') {
      seen.registers += 1
      const { files } = request.postDataJSON() as { files: Omit<Row, 'id' | 'status'>[] }
      const targets = files.map((f) => {
        const id = `f${(seen.registered += 1)}`
        rows.push({
          ...f,
          id,
          status: 'pending',
          error_code: null,
          page_index: null,
          thumb_url: null,
        })
        const base = uploadBase ?? `${SUPABASE_URL}/storage/v1/object/upload/sign/originals`
        return { file_id: id, kind: f.kind, mime: f.mime, upload_url: `${base}/${id}`, headers: {} }
      })
      return json(201, { files: targets })
    }
    if (pathname === '/projects/p1/submit' && method === 'POST') {
      seen.submits += 1
      seen.submit = request.postDataJSON()
      status = 'ingesting'
      seen.polls = 0
      return json(202, { id: 'j1', project_id: 'p1', status: 'queued', created_at: '' })
    }
    if (pathname === '/projects/p1/jobs/ingest/retry' && method === 'POST') {
      retried = true
      return json(202, { id: 'j2', project_id: 'p1', status: 'queued', created_at: '' })
    }
    if (method === 'DELETE' && pathname.startsWith('/projects/p1/files/')) {
      if (deleteFails) return json(500, { error: { code: 'internal_error', message: 'x' } })
      const at = rows.findIndex((r) => pathname.endsWith(`/${r.id}`))
      if (at >= 0) rows.splice(at, 1)
      return json(204)
    }
    // no draft yet: step 02 starts one from the plan and photos of the ingest
    if (pathname === '/projects/p1/scene' && method === 'GET') {
      return json(404, { error: { code: 'scene_not_found', message: 'Scene not found.' } })
    }
    if (pathname === '/projects/p1/jobs/latest' && stuck && !retried) {
      return json(200, {
        id: 'j1',
        project_id: 'p1',
        status: 'running',
        error_code: null,
        attempts: 1,
        stale: true,
        files: [],
      })
    }
    if (pathname === '/projects/p1/jobs/latest') {
      const finished = (seen.polls += 1) > 1
      if (finished) {
        // Only the first ingest finds the bad photo: after a replace the second one is clean.
        const final = outcome === 'needs_fix' && seen.submits > 1 ? 'ready' : outcome
        status = final
        // The ingest processed every file: it is valid and has a signed thumbnail.
        for (const r of rows) {
          r.status = 'valid'
          r.thumb_url = `${SUPABASE_URL}/storage/v1/object/sign/thumbs/${r.id}/thumb.jpg?token=t`
        }
        if (final === 'needs_fix') {
          Object.assign(
            rows.find((r) => r.kind === 'photo')!,
            {
              status: 'invalid',
              error_code: 'corrupt_file',
            },
          )
        }
      }
      return json(200, {
        id: 'j1',
        project_id: 'p1',
        status: finished ? 'done' : 'running',
        error_code: null,
        attempts: 1,
        files: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          status: finished ? r.status : 'uploaded',
          error_code: null,
          width: r.kind === 'plan' ? 2400 : 800,
          height: r.kind === 'plan' ? 1200 : 600,
        })),
      })
    }
    return json(404, { error: { code: 'not_found', message: 'Not found.' } })
  })
  return { rows, seen }
}

const THUMB = makePng(112, [200, 140, 80])
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAXz8bOgAAAABJRU5ErkJggg==',
  'base64',
)
const file = (name: string, mimeType = 'image/png', buffer = PNG) => ({ name, mimeType, buffer })
const planInput = (page: Page) => page.locator('input[type=file]').nth(0)
const photoInput = (page: Page) => page.locator('input[type=file]').nth(1)

async function addAll(page: Page) {
  await planInput(page).setInputFiles(file('plan.png'))
  await photoInput(page).setInputFiles(['a', 'b', 'c'].map((n) => file(`${n}.png`)))
  await expect(page.getByText(/Uploaded$/)).toHaveCount(4)
}

/** Presses Replace and answers the file picker the way a user would. */
async function replaceWith(page: Page, chosen: ReturnType<typeof file>) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /^Replace / }).click()
  await (await chooser).setFiles(chosen)
}

const send = (page: Page) => page.getByRole('button', { name: 'Check my files' })

test('uploads a plan and photos, sends the details and follows the ingest to ready', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { seen } = await mockBackend(page)
  await page.goto('/projects/p1')
  await expect(page.getByRole('heading', { name: 'Arles bedroom' })).toBeFocused()
  await expect(send(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(send(page)).toHaveAccessibleDescription('Add the floor plan.')

  await addAll(page)
  await expect(send(page)).not.toHaveAttribute('aria-disabled', 'true')

  const toggle = page.getByRole('button', { name: 'Add description' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.getByLabel('Area (m²)').fill('85,5')
  await page.getByLabel('Description').fill('Sunny corner flat')
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/uploader-4d.png` })
  await send(page).dblclick()

  await expect(page.getByRole('heading', { name: 'Checking your files' })).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeFocused({
    timeout: 15_000,
  })
  expect(seen.submits).toBe(1) // the double click sent one request
  expect(seen.submit).toEqual({
    plan_page_index: 0,
    area_m2: 85.5,
    area_kind: 'useful',
    description: 'Sunny corner flat',
  })
})

test('opens step 02 over the signed plan and no request leaves the app', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await mockBackend(page)
  const foreign: string[] = []
  const known = [SUPABASE_URL, API, APP].map((u) => new URL(u).origin)
  page.on('request', (r) => {
    const { protocol, origin } = new URL(r.url())
    if (!['data:', 'blob:'].includes(protocol) && !known.includes(origin)) foreign.push(r.url())
  })
  await page.goto('/projects/p1')
  await addAll(page)
  await send(page).click()
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeFocused({
    timeout: 15_000,
  })
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start tracing' })).toBeVisible()
  // the plan is the signed derivative: a thumbnail of the mocked storage, never an original
  const href = await page.locator('svg image').first().getAttribute('href')
  expect(href).toContain('/storage/v1/object/sign/thumbs/')
  expect(foreign).toEqual([])
})

/** The empty upload screen at a size, settled: fonts loaded, nothing hovered or focused. */
async function openEmpty(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await mockBackend(page, { name: 'The Arles bedroom' })
  await page.goto('/projects/p1')
  await expect(page.getByText('0 of 2 required sources')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

const box = async (locator: Locator) => (await locator.boundingBox())!
const zone = (page: Page, name: string) => page.getByRole('group', { name })

test('captures the upload screen for design review', async ({ page }) => {
  test.skip(!shotsDir, 'only with DESIGN_SHOTS_DIR')
  await openEmpty(page, 1920, 1080)
  await page.screenshot({ path: `${shotsDir}/uploader-maqueta.png` })
  await openEmpty(page, 1280, 800)
  await page.screenshot({ path: `${shotsDir}/uploader-maqueta-1280.png` })
})

test('lays the screen out as designed at 1920x1080, on every OS', async ({ page }) => {
  await openEmpty(page, 1920, 1080)
  const [plan, photos] = [await box(zone(page, 'Floor plan')), await box(zone(page, 'Photos'))]
  const overview = await box(page.getByRole('complementary', { name: 'Project overview' }))
  expect(Math.abs(plan.y - photos.y)).toBeLessThan(1)
  expect(photos.x).toBeGreaterThan(plan.x + plan.width)
  expect(overview.x).toBeGreaterThanOrEqual(photos.x + photos.width)
  expect(overview.width).toBeGreaterThan(400)

  const note = await box(page.getByText(/Secure uploads/))
  const cta = await box(send(page))
  expect(cta.x).toBeGreaterThan(note.x + note.width)
  expect(Math.abs(note.y + note.height / 2 - (cta.y + cta.height / 2))).toBeLessThan(cta.height / 2)
  expect(cta.x + cta.width).toBeGreaterThan(overview.x + overview.width / 2)
  expect(cta.y).toBeGreaterThan(overview.y + overview.height)

  // The collapsed details are really hidden: "hidden" wins over the panel's flex.
  const display = await page
    .getByLabel('Area (m²)')
    .evaluate((el) => getComputedStyle(el.closest('[hidden]')!).display)
  expect(display).toBe('none')
})

test('stacks the dropzones and keeps them wide at 1024 px', async ({ page }) => {
  await openEmpty(page, 1024, 768)
  const [plan, photos] = [await box(zone(page, 'Floor plan')), await box(zone(page, 'Photos'))]
  expect(plan.width).toBeGreaterThan(400)
  expect(photos.width).toBeGreaterThan(400)
  expect(photos.y).toBeGreaterThan(plan.y + plan.height - 1)
})

test('puts the dropzones side by side, summary below, at 1280 px', async ({ page }) => {
  await openEmpty(page, 1280, 800)
  const [plan, photos] = [await box(zone(page, 'Floor plan')), await box(zone(page, 'Photos'))]
  const overview = await box(page.getByRole('complementary', { name: 'Project overview' }))
  expect(Math.abs(plan.y - photos.y)).toBeLessThan(1)
  expect(plan.width).toBeGreaterThan(400)
  expect(photos.width).toBeGreaterThan(400)
  expect(overview.y).toBeGreaterThan(plan.y + plan.height)
})

// Just the `ftyp heic` box of a HEIC file: enough for the type and the signature, and no decoder
// can read it, which is what Edge does with a real one (it has no HEIC decoder).
const HEIC_HEADER = Buffer.from([
  ...[0, 0, 0, 24], // box size
  ...Buffer.from('ftypheic'),
  ...[0, 0, 0, 0], // minor version
  ...Buffer.from('mif1heic'),
])

test('rejects a HEIC photo this browser cannot decode, with how to get a JPG', async ({ page }) => {
  const { seen } = await mockBackend(page)
  await page.goto('/projects/p1')
  await photoInput(page).setInputFiles(file('hall.heic', 'image/heic', HEIC_HEADER))
  await expect(page.getByRole('alert')).toContainText(
    'hall.heic could not be converted: this browser cannot open HEIC photos. Open it in Photos and export it as JPG, or upload it from Safari.',
  )
  expect(seen.registers).toBe(0)
})

test('rejects a HEIC photo without a MIME type, as Windows gives it', async ({ page }) => {
  const { seen } = await mockBackend(page)
  await page.goto('/projects/p1')
  await photoInput(page).setInputFiles(file('IMG_1.HEIC', '', HEIC_HEADER))
  await expect(page.getByRole('alert')).toContainText('IMG_1.HEIC could not be converted')
  expect(seen.registers).toBe(0)
})

test('does not block the rest of the batch when one HEIC photo fails', async ({ page }) => {
  const { seen } = await mockBackend(page)
  await page.goto('/projects/p1')
  await photoInput(page).setInputFiles([
    file('hall.heic', 'image/heic', HEIC_HEADER),
    file('kitchen.png'),
  ])
  await expect(page.getByRole('alert')).toContainText('hall.heic could not be converted')
  await expect(page.getByText(/Uploaded$/)).toHaveCount(1)
  expect(seen.registers).toBe(1)
})

// The conversion relies on this: a canvas keeps pixels only, so the JPEG has no EXIF/GPS segment.
test('a canvas JPEG carries no EXIF or GPS data', async ({ page }) => {
  await page.goto('/')
  const hasExif = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
    const bytes = new Uint8Array(await blob!.arrayBuffer())
    const text = String.fromCharCode(...bytes)
    return text.includes('Exif') || text.includes('GPS') || text.includes('http://ns.adobe.com')
  })
  expect(hasExif).toBe(false)
})

// The slow server is a random local port, outside the CSP connect-src (Supabase and the API);
// the real signed URLs are on the Supabase origin, which the CSP allows.
test.describe('with the CSP bypassed', () => {
  test.use({ bypassCSP: true })
  test('shows intermediate progress while a large file uploads', async ({ page }) => {
    test.setTimeout(120_000) // the slow server is slower still with the other specs running
    // The mocked route would answer at once, so this PUT goes to a real server that reads slowly.
    const server = await slowServer()
    try {
      const { port } = server.address() as AddressInfo
      await mockBackend(page, { uploadBase: `http://127.0.0.1:${port}` })
      await page.goto('/projects/p1')
      await planInput(page).setInputFiles(
        file('plan.png', 'image/png', Buffer.alloc(19 * 1024 * 1024)),
      )
      const bar = page.getByRole('progressbar').first()
      const values = new Set<number>()
      await expect(async () => {
        // The bar is gone once the upload ends, so a missing bar is not an error.
        const now = await bar.getAttribute('aria-valuenow', { timeout: 200 }).catch(() => null)
        if (now !== null) values.add(Number(now))
        await expect(page.getByText(/Uploaded$/)).toBeVisible({ timeout: 100 })
      }).toPass({ timeout: 110_000, intervals: [50] })
      expect([...values].some((v) => v > 0 && v < 100)).toBe(true)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

test('returns to the uploader with the invalid file marked after the ingest', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await mockBackend(page, { outcome: 'needs_fix' })
  await page.goto('/projects/p1')
  await addAll(page)
  await send(page).click()
  await expect(page.getByText('1 file needs fixing')).toBeVisible({ timeout: 15_000 })
  await expect(
    page.getByText('The file is damaged or unreadable. Choose another one.'),
  ).toBeVisible()
  await expect(send(page)).toHaveAttribute('aria-disabled', 'true')
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/uploader-error.png` })
})

test('replaces the invalid photo from its card and sends again', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { seen } = await mockBackend(page, { outcome: 'needs_fix' })
  await page.goto('/projects/p1')
  await addAll(page)
  await send(page).click()
  await expect(page.getByText('1 file needs fixing')).toBeVisible({ timeout: 15_000 })
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/replace.png` })
  await replaceWith(page, file('fixed.png'))
  await expect(page.getByRole('listitem', { name: 'fixed.png' })).toBeFocused()
  await expect(
    page.getByText('The file is damaged or unreadable. Choose another one.'),
  ).toHaveCount(0)
  await expect(send(page)).not.toHaveAttribute('aria-disabled', 'true')
  await send(page).click()
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeVisible({
    timeout: 15_000,
  })
  expect(seen.submits).toBe(2)
})

test('keeps the invalid photo and says so when its delete fails', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { seen } = await mockBackend(page, { outcome: 'needs_fix', deleteFails: true })
  await page.goto('/projects/p1')
  await addAll(page)
  await send(page).click()
  await expect(page.getByText('1 file needs fixing')).toBeVisible({ timeout: 15_000 })
  const registers = seen.registers
  await replaceWith(page, file('fixed.png'))
  await expect(page.getByRole('alert')).toContainText('Something went wrong. Try again.')
  await expect(page.getByRole('button', { name: /^Replace / })).toBeVisible()
  await expect(page.getByText('fixed.png')).toHaveCount(0)
  expect(seen.registers).toBe(registers)
})

test('shows a stuck job with Try again, and follows the new job after it', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await mockBackend(page, { stuck: true })
  await page.goto('/projects/p1')
  await addAll(page)
  await send(page).click()
  await expect(page.getByRole('alert')).toContainText('Processing seems stuck.', {
    timeout: 15_000,
  })
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/stuck.png` })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeVisible({
    timeout: 15_000,
  })
})

test('is usable at 1024 px without horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockBackend(page)
  await page.goto('/projects/p1')
  await addAll(page)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBe(0)
})

/** Accepts a PUT but reads the body in small steps, so the browser reports partial progress. */
function slowServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
    }
    if (req.method === 'OPTIONS') return void res.writeHead(204, headers).end()
    req.on('data', () => {
      req.pause()
      setTimeout(() => req.resume(), 15)
    })
    req.on('end', () => res.writeHead(200, headers).end())
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const PDF = (pages: number) =>
  file(
    'plan.pdf',
    'application/pdf',
    makePdf(Array.from({ length: pages }, (_, i) => 100 + i * 100)),
  )

/** The picker with a 3-page PDF: pdf.js runs for real, in the browser, from the bundled worker. */
async function addPdfPlan(page: Page, pages: number) {
  await planInput(page).setInputFiles(PDF(pages))
  await photoInput(page).setInputFiles(['a', 'b', 'c'].map((n) => file(`${n}.png`)))
  await expect(page.getByText(/Uploaded$/)).toHaveCount(4)
}

test('sends the page chosen from a PDF plan, with no request leaving the app', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const { seen } = await mockBackend(page)
  const foreign: string[] = []
  const known = [SUPABASE_URL, API, APP].map((u) => new URL(u).origin)
  page.on('request', (r) => {
    const { protocol, origin } = new URL(r.url())
    if (!['data:', 'blob:'].includes(protocol) && !known.includes(origin)) foreign.push(r.url())
  })
  await page.goto('/projects/p1')
  await addPdfPlan(page, 3)

  const group = page.getByRole('radiogroup', { name: 'Plan page' })
  await expect(group.getByRole('radio')).toHaveCount(3)
  await expect(page.getByRole('radio', { name: 'Page 1', exact: true })).toBeChecked()
  // The canvases are really drawn (not left blank).
  await expect
    .poll(() =>
      group
        .locator('canvas')
        .nth(1)
        .evaluate((c: HTMLCanvasElement) => {
          const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
          return data.some((v, i) => i % 4 === 0 && v < 50)
        }),
    )
    .toBe(true)
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/uploader-pdf-pages.png` })

  await page.getByRole('radio', { name: 'Page 1', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Page 2', exact: true })).toBeChecked()
  await send(page).click()
  await expect(page.getByRole('heading', { name: 'Checking your files' })).toBeFocused()
  expect((seen.submit as { plan_page_index: number }).plan_page_index).toBe(1)
  expect(foreign).toEqual([])
})

test('shows no page picker for a one-page PDF', async ({ page }) => {
  await mockBackend(page)
  await page.goto('/projects/p1')
  await addPdfPlan(page, 1)
  await expect(page.getByText('Reading the PDF pages…')).toHaveCount(0)
  await expect(page.getByRole('radiogroup')).toHaveCount(0)
})

for (const scheme of SCHEMES) {
  test.describe(`responsive, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme })
    for (const width of WIDTHS) {
      test(`the upload screen fits ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        await mockBackend(page, {
          name: 'A very long project name that has to wrap by words and never overflow the screen',
        })
        await page.goto('/projects/p1')
        await expect(page.getByText('0 of 2 required sources')).toBeVisible()
        await planInput(page).setInputFiles(
          file('the-floor-plan-of-the-whole-apartment-final-version-2.png'),
        )
        await photoInput(page).setInputFiles(
          file('living-room-with-the-big-window-facing-south-west.png'),
        )
        await expect(page.getByText(/Uploaded$/)).toHaveCount(2)
        await expectNoHorizontalScroll(page)
        await expectButtonTargets(page)
        if (shotsDir)
          await page.screenshot({ path: `${shotsDir}/responsive/upload-${scheme}-${width}.png` })
        await expectNavFor(page, width)
      })
    }
  })
}

for (const width of [1024, 1920]) {
  test(`keeps the stepper in one row at ${width} px`, async ({ page }) => {
    await openEmpty(page, width, 900)
    const steps = page.getByRole('list', { name: 'Progress' })
    const tops = await steps
      .getByRole('listitem')
      .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)))
    expect(new Set(tops).size).toBe(1)
    // Nothing of the row is cut: the list is as wide as its content.
    const { scrollWidth, clientWidth } = await steps.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  })
}

test('fits 320 px with the text at 200%', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await mockBackend(page, { name: 'The Arles bedroom' })
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%'
    })
  })
  await page.goto('/projects/p1')
  await expect(page.getByText(/of 2 required sources/)).toBeVisible()
  await planInput(page).setInputFiles(file('plan.png'))
  await expect(page.getByText(/Uploaded$/)).toHaveCount(1)
  await expectNoHorizontalScroll(page)
  // The last crumb keeps room to be read (it wraps under the others instead of vanishing).
  const crumb = await box(
    page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current]'),
  )
  expect(crumb.width).toBeGreaterThan(48)
  await page.getByRole('button', { name: 'Open menu' }).click()
  const panel = await box(page.getByRole('dialog', { name: 'Main menu' }))
  expect(panel.x).toBeGreaterThanOrEqual(0)
  expect(panel.x + panel.width).toBeLessThanOrEqual(320)
})
