import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { bareFlatJson, cleanFlatJson, mockStep02 } from './fixtures/step02'

// Step 02 on the project page, against the production build with Supabase and the API mocked.
test.skip(!!process.env['E2E_SUPABASE'], 'these specs mock Supabase and the API')

const shotsDir = process.env['DESIGN_SHOTS_DIR']
const SIZES = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]

/** The editor settled for a capture: fonts loaded, nothing hovered. */
async function shot(page: Page, name: string, sizes = SIZES) {
  if (!shotsDir) return
  for (const size of sizes) {
    await page.setViewportSize(size)
    await page.evaluate(() => document.fonts.ready)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: `${shotsDir}/${name}-${size.width}.png`, fullPage: true })
  }
}

test('asks to start tracing when nothing was analysed, and the first save is revision 0', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  const seen = await mockStep02(page, { status: 'ready', draft: null })
  await page.goto('/projects/p1')
  await expect(page.getByRole('heading', { name: 'Check your floor plan.' })).toBeFocused()
  await expect(
    page.getByText('Start by setting the scale and tracing the outer walls'),
  ).toBeVisible()
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await shot(page, 'preflight-page-empty')
  await page.setViewportSize({ width: 1920, height: 1000 })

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
  await page.setViewportSize({ width: 1920, height: 1000 })
  const seen = await mockStep02(page, { save: 'conflict' })
  await page.goto('/projects/p1')
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Room Dormitorio/ })).toBeVisible()
  await shot(page, 'preflight-page-editing', [...SIZES, { width: 1920, height: 1000 }])
  await page.setViewportSize({ width: 1920, height: 1000 })

  const height = page.getByLabel(/^Wall height/)
  await height.fill('2.8')
  await height.press('Enter')
  await expect(page.getByText('This plan changed in another tab.')).toBeVisible({ timeout: 5000 })
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toBeDisabled()
  await shot(page, 'preflight-page-conflict')
  expect(seen.puts).toHaveLength(1)
})

test('draws the plan image over the whole rectangle of the plan, in its own proportion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page)
  await page.goto('/projects/p1')
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  const plan = { widthPx: 2400, heightPx: 1200 } // the plan of the small flat
  const image = await page.evaluate(async () => {
    const element = document.querySelector('[role="application"] image')!
    const box = element.getBoundingClientRect()
    const bitmap = new Image()
    bitmap.src = element.getAttribute('href')!
    await bitmap.decode()
    return {
      natural: bitmap.naturalWidth / bitmap.naturalHeight,
      box: box.width / box.height,
      boxWidth: box.width,
    }
  })
  const shape = plan.widthPx / plan.heightPx
  expect(image.natural).toBeCloseTo(shape, 2) // not a square thumbnail stretched or letterboxed
  expect(image.box).toBeCloseTo(shape, 2)
  expect(image.boxWidth).toBeGreaterThan(300)
})

test('the plan stays inside the canvas and the walls sit on the drawing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page)
  await page.goto('/projects/p1')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  await expect(canvas).toBeVisible()
  const [c, i, w] = await page.evaluate(() => {
    const rect = (el: Element | null) => el!.getBoundingClientRect().toJSON()
    return [
      rect(document.querySelector('[role="application"]')),
      rect(document.querySelector('[role="application"] image')),
      rect(document.querySelector('[role="application"] [data-plan-item]')),
    ]
  })
  expect(i.left).toBeGreaterThanOrEqual(c.left - 1)
  expect(i.right).toBeLessThanOrEqual(c.right + 1)
  expect(w.left).toBeGreaterThanOrEqual(i.left - 1)
  expect(w.right).toBeLessThanOrEqual(i.right + 1)
})

test('with the sidebar of the app the plan takes the width and the inspector is in Details', async ({
  page,
}) => {
  await mockStep02(page)
  for (const [width, beside] of [
    [1280, false],
    [1920, true],
  ] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/projects/p1')
    const canvas = page.getByRole('application', { name: 'Floor plan' })
    await expect(canvas).toBeVisible()
    if (beside) {
      await expect(page.getByRole('heading', { name: 'Scene' })).toBeVisible()
      expect((await canvas.boundingBox())!.width).toBeGreaterThan(700)
    } else {
      await expect(page.getByRole('button', { name: 'Details' })).toBeVisible()
      // room to trace, not the 430 px of before
      await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(800)
    }
  }
})

test('approves with the keyboard, shows the approved state and opens the 3D tour', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  const seen = await mockStep02(page, { draft: cleanFlatJson() })
  await page.goto('/projects/p1')
  await expect(page.getByText('Ready to approve.')).toBeVisible()

  const approve = page.getByRole('button', { name: 'Approve & generate' })
  await approve.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Approved · v1')).toBeVisible()
  expect(seen.approves).toBe(1)
  await expect(page.getByRole('button', { name: 'Edit plan' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toBeDisabled()
  await shot(page, 'preflight-page-approved')
  await page.setViewportSize({ width: 1920, height: 1000 })

  await page.getByRole('button', { name: 'Edit plan' }).click()
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeFocused()
  const height = page.getByLabel(/^Wall height/)
  await height.fill('2.8')
  await height.press('Enter')
  await expect(page.getByText('Edited since v1')).toBeVisible()
  await expect.poll(() => seen.puts.length, { timeout: 5000 }).toBe(1)
  await expect(page.getByText('All changes saved')).toBeVisible()
})

test('says what is missing and keeps Approve from working while it is', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const seen = await mockStep02(page)
  await page.goto('/projects/p1')
  const approve = page.getByRole('button', { name: 'Approve & generate' })
  await expect(approve).toHaveAttribute('aria-disabled', 'true')
  await expect(approve).toHaveAccessibleDescription(/4 items to review/)
  await approve.click({ force: true }) // aria-disabled still takes the press, and ignores it
  await approve.focus()
  await page.keyboard.press('Enter')
  expect(seen.approves).toBe(0)
})

test('opens the approved 3D tour of an approved project and goes back to the uploads', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page, { status: 'approved', draft: cleanFlatJson() })
  await page.goto('/projects/p1')
  await expect(page.getByText('Approved · v1')).toBeVisible()
  await page.getByRole('button', { name: 'Open 3D tour' }).click()
  await expect(page.getByRole('heading', { name: 'Your 3D tour' })).toBeFocused()
  await expect(page.getByRole('img', { name: /3D view of the floor plan/ })).toBeVisible()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Walk through your tour.' }),
  ).toBeVisible()
  await expect(page.getByText('Phase 03 / 03')).toBeVisible()
  await page.getByRole('button', { name: 'Back to plan' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Check your floor plan.' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open 3D tour' })).toBeFocused()
})

test('downloads the approved 3D tour as a GLB and as a ZIP', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page, { status: 'approved', draft: cleanFlatJson() })
  await page.goto('/projects/p1')
  await page.getByRole('button', { name: 'Open 3D tour' }).click()

  const glbDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download GLB' }).click()
  const glb = await glbDownload
  expect(glb.suggestedFilename()).toBe('tour-v1.glb')
  expect(
    readFileSync((await glb.path())!)
      .subarray(0, 4)
      .toString('latin1'),
  ).toBe('glTF')

  const zipDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download ZIP' }).click()
  const zip = await zipDownload
  expect(zip.suggestedFilename()).toBe('tour-v1.zip')
  const entries = unzipSync(readFileSync((await zip.path())!))
  expect(Object.keys(entries).sort()).toEqual([
    'index.html',
    'scene-data.js',
    'scene.glb',
    'scene.json',
    'viewer.js',
  ])

  // The extracted index.html opened from disk (file://, no server, no network) draws the scene.
  const dir = mkdtempSync(join(tmpdir(), 'tour-zip-'))
  for (const [name, bytes] of Object.entries(entries)) writeFileSync(join(dir, name), bytes)
  const viewer = await page.context().newPage()
  const problems: string[] = []
  viewer.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  viewer.on('pageerror', (e) => problems.push(e.message))
  const requested: string[] = []
  viewer.on('request', (r) => requested.push(r.url()))
  await viewer.setViewportSize({ width: 800, height: 600 })
  await viewer.goto(pathToFileURL(join(dir, 'index.html')).href)
  await expect(viewer.locator('canvas')).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Walk' })).toBeVisible()
  await viewer.waitForTimeout(500)
  expect(await distinctColors(page, await viewer.screenshot())).toBeGreaterThan(5)

  await viewer.getByRole('button', { name: 'Walk' }).click()
  await viewer.keyboard.down('KeyW')
  await viewer.waitForTimeout(300)
  await viewer.keyboard.up('KeyW')
  await expect(viewer.locator('[aria-live=polite]')).not.toBeEmpty()

  expect(problems).toEqual([])
  expect(requested.every((url) => url.startsWith('file://'))).toBe(true)
})

/** How many distinct colours a PNG has, counted in a throwaway page so no PNG decoder is needed. */
async function distinctColors(page: Page, png: Buffer): Promise<number> {
  const decoder = await page.context().newPage()
  try {
    return await decoder.evaluate(async (base64) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 4)
        seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return seen.size
    }, png.toString('base64'))
  } finally {
    await decoder.close()
  }
}

test('goes back to the uploads read-only and explains why', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page)
  await page.goto('/projects/p1')
  await page.getByRole('button', { name: 'Back to uploads' }).click()
  await expect(page.getByRole('heading', { name: 'Your uploads' })).toBeFocused()
  await expect(page.getByText(/analyse again, which discards the draft/)).toBeVisible()
  await page.getByRole('button', { name: 'Back to plan' }).click()
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
})

test('on a phone there are no tracing tools, a notice says why, and the plan can still be approved', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const seen = await mockStep02(page, { draft: cleanFlatJson() })
  await page.goto('/projects/p1')
  const bar = page.getByRole('toolbar', { name: 'Tools' })
  await expect(bar).toBeVisible()
  await expect(bar.getByRole('button')).toHaveCount(2)
  for (const name of ['Wall', 'Door', 'Window', 'Room', 'Scale']) {
    await expect(bar.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await expect(page.getByText('Trace walls on a larger screen')).toBeVisible()

  // the box follows the shape of the plan, not a fixed tall one
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  const box = (await canvas.boundingBox())!
  const plan = cleanFlatJson().plan
  const shape = box.width * (plan.heightPx / plan.widthPx)
  expect(box.height).toBeCloseTo(Math.min(560, Math.max(256, shape)), 0)
  expect(box.height).toBeLessThan(560) // no longer the tall box of every plan
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  await page.getByRole('button', { name: 'Approve & generate' }).click()
  await expect(page.getByText('Approved · v1')).toBeVisible()
  expect(seen.approves).toBe(1)
  await shot(page, 'preflight-page-approved-phone')
})

test('the bottom bar stays in view from a tablet to the side-by-side editor, and not beyond', async ({
  page,
}) => {
  await mockStep02(page, { draft: cleanFlatJson() })
  for (const [width, sticky] of [
    [768, true],
    [1024, true],
    [1279, true],
    [1280, false],
  ] as const) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto('/projects/p1')
    const approve = page.getByRole('button', { name: 'Approve & generate' })
    await expect(approve).toBeVisible()
    const bar = page.getByText('Ready to approve.').locator('..')
    expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe(
      sticky ? 'sticky' : 'static',
    )
    if (sticky) {
      await page.evaluate(() => window.scrollTo(0, 0))
      const rect = (await approve.boundingBox())!
      expect(rect.y + rect.height).toBeLessThanOrEqual(700)
    }
  }
})

test('the scale drawer is above the bottom bar: Use this scale takes a real click at 1024 x 768', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockStep02(page) // a draft with things to fix: the bar is up and tall
  await page.goto('/projects/p1')
  await expect(page.getByText(/^Before you can approve/)).toBeVisible()
  await page.getByRole('button', { name: 'Details' }).click()
  await page.getByRole('button', { name: /^Scale, 1 m = / }).click()
  const dialog = page.getByRole('dialog', { name: 'Set the scale' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Wall of the plan').selectOption({ index: 1 })
  await dialog.getByLabel(/^Length/).fill('10')
  const use = dialog.getByRole('button', { name: 'Use this scale' })
  const onTop = await use.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })
  expect(onTop).toBe(true)
  await use.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Scale set:' })).toBeVisible()
})

test('the scroll padding is the real height of the bar, also with a long help text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 700 })
  await mockStep02(page) // a draft with things to fix: the help is long
  await page.goto('/projects/p1')
  const bar = page.getByText(/^Before you can approve/).locator('..')
  await expect(bar).toBeVisible()
  await expect
    .poll(async () => {
      const [height, padding] = await Promise.all([
        bar.evaluate((el) => el.getBoundingClientRect().height),
        page.evaluate(() =>
          parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
        ),
      ])
      return Math.abs(height - padding) < 1 ? height : -1
    })
    .toBeGreaterThan(0)
})

test('the toolbar is one Tab stop and the arrows move along it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page)
  await page.goto('/projects/p1')
  const select = page
    .getByRole('toolbar', { name: 'Tools' })
    .getByRole('button', { name: 'Select' })
  await select.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="toolbar"]'))).toBe(
    false,
  )
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toBeFocused()
})

test('on a phone the card says tracing needs a larger screen and sits inside the plan and covers neither the chips nor the zoom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStep02(page, { status: 'ready', draft: null })
  await page.goto('/projects/p1')
  const card = page.getByText('Review your plan here. Tracing needs a larger screen.').locator('..')
  await expect(card).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start tracing' })).toHaveCount(0)
  const [cardBox, canvasBox, chipBox] = await Promise.all([
    card.boundingBox(),
    page.getByRole('application', { name: 'Floor plan' }).boundingBox(),
    page.getByText('Nothing to review').boundingBox(),
  ])
  expect(cardBox!.y).toBeGreaterThanOrEqual(canvasBox!.y)
  expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(canvasBox!.y + canvasBox!.height)
  expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(chipBox!.y)
})

test('analyzing: reads the plan, then the editor opens when the project is ready', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStep02(page, { status: 'analyzing', draft: null, analyzingReads: 1 })
  await page.goto('/projects/p1')
  await expect(page.getByText('We are reading your plan')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toBeDisabled()
  await expect(page.getByText('Your plan is ready')).toBeAttached({ timeout: 8000 })
  await expect(page.getByText('We are reading your plan')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Start tracing' })).toBeVisible()
})

for (const skip of ['ok', 'not_stuck'] as const) {
  test(`analyzing: a stuck analysis offers Continue without suggestions (skip ${skip})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const seen = await mockStep02(page, {
      status: 'analyzing',
      draft: null,
      analyzeJob: 'stale',
      skip,
    })
    await page.goto('/projects/p1')
    // the said region repeats the text for assistive tech: the alert is the visible one
    await expect(page.locator('p', { hasText: 'Suggestions are taking too long.' })).toBeVisible({
      timeout: 8000,
    })
    await shot(page, 'fase-c-analyze-stuck')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByRole('button', { name: 'Continue without suggestions' }).click()
    await expect(page.getByRole('button', { name: 'Start tracing' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue without suggestions' })).toBeHidden()
    expect(seen.skips).toBe(1)
  })
}

/** A room traced by its corners (metres), and its type chosen in the inspector. */
async function addRoom(page: Page, corners: [number, number][], type: string) {
  const row = page.locator('details[data-row]', { hasText: 'Add room' }).first()
  if (!(await row.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await row.locator('summary').click()
  }
  for (const [i, [x, y]] of corners.entries()) {
    if (i >= 3) await page.getByRole('button', { name: 'Add corner' }).click()
    await page.getByLabel(`Corner ${i + 1} x (m)`).fill(String(x))
    await page.getByLabel(`Corner ${i + 1} y (m)`).fill(String(y))
  }
  await page.getByRole('button', { name: 'Add room from corners' }).click()
  await page.getByLabel('Type', { exact: true }).selectOption(type)
  await page.getByRole('button', { name: 'Back to scene' }).click()
}
const KITCHEN_ROOM: [number, number][] = [
  [0.5, 0.5],
  [3, 0.5],
  [3, 3],
  [0.5, 3],
]
const BEDROOM_ROOM: [number, number][] = [
  [4, 0.5],
  [7, 0.5],
  [7, 3],
  [4, 3],
]

test('a kitchen gets the photo the classifier saw in one, and the others say what they look like', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  const hints = [
    { type: 'kitchen', confidence: 0.82 },
    { type: 'bedroom', confidence: 0.5 },
    { type: 'bathroom', confidence: 0.7 },
  ]
  await mockStep02(page, { status: 'ready', draft: bareFlatJson(), hints })
  await page.goto('/projects/p1')
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await addRoom(page, KITCHEN_ROOM, 'kitchen')
  await expect(page.getByText('Photo 1 assigned to Kitchen.')).toBeAttached()

  const photosRow = () => page.locator('summary', { hasText: 'Photos' })
  await photosRow().click()
  const photos = page.getByRole('list', { name: 'Photos' }).getByRole('listitem')
  await expect(photos.nth(0)).toContainText('Estimated, 82 % sure')
  await expect(photos.nth(1)).toContainText('Not assigned. Looks like a bedroom.')
  await expect(page.getByLabel('Room of photo 3')).toHaveAccessibleDescription(
    'Not assigned. Looks like a bathroom.',
  )
  if (shotsDir) {
    // the inspector sits in the Details drawer below the wide editor: open it for the capture
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 5000 })
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await page.reload() // the draft was saved: the same photos, from a closed drawer
      await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
      const details = page.getByRole('button', { name: 'Details', exact: true })
      if (await details.isVisible()) await details.click()
      await page.locator('summary:visible', { hasText: 'Photos' }).click()
      await expect(page.getByLabel('Room of photo 3')).toBeVisible()
      await page.getByRole('list', { name: 'Photos' }).evaluate((el) => el.scrollIntoView())
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(500) // the drawer settles
      await page.screenshot({ path: `${shotsDir}/fase-c-photo-suggestions-${size.width}.png` })
    }
  }
})

test('a suggestion under 0.6 stays to review and blocks Approve until Confirm', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  const hints = [
    { type: 'kitchen', confidence: 0.82 },
    { type: 'bedroom', confidence: 0.5 },
    { type: 'kitchen', confidence: 0.9 },
  ]
  const seen = await mockStep02(page, { status: 'ready', draft: bareFlatJson(), hints })
  await page.goto('/projects/p1')
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await addRoom(page, KITCHEN_ROOM, 'kitchen')
  await addRoom(page, BEDROOM_ROOM, 'bedroom')

  await expect(page.getByText('Photo 2 assigned to Bedroom, to review.')).toBeAttached()
  const approve = page.getByRole('button', { name: 'Approve & generate' })
  await expect(approve).toHaveAttribute('aria-disabled', 'true')
  await expect(approve).toHaveAccessibleDescription(/1 item to review/)
  await approve.click({ force: true })
  expect(seen.approves).toBe(0)

  await page.locator('summary', { hasText: 'To review' }).click()
  await expect(page.getByRole('list', { name: 'To review' })).toContainText('photo 2')
  await page.getByRole('button', { name: /^Confirm / }).click()
  await expect(page.getByText('Ready to approve.')).toBeVisible()
  await approve.click()
  await expect(page.getByText('Approved · v1')).toBeVisible()
  expect(seen.approves).toBe(1)
})

test('a draft with rooms and waiting photos gets the suggestions on opening, saved before Approve', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  const hints = [
    { type: 'kitchen', confidence: 0.9 }, // the only open-plan room takes it
    { type: 'bedroom', confidence: 0.9 },
    { type: 'bathroom', confidence: 0.9 },
  ]
  const seen = await mockStep02(page, { draft: bareFlatJson(true), hints })
  await page.goto('/projects/p1')
  await expect(page.getByText('Ready to approve.')).toBeVisible()
  await expect.poll(() => seen.puts.length, { timeout: 5000 }).toBe(1)
  const photos = seen.puts[0]!.scene['photos'] as { roomId: string | null }[]
  expect(photos.every((p) => p.roomId !== null)).toBe(true)
  await page.getByRole('button', { name: 'Approve & generate' }).click()
  await expect(page.getByText('Approved · v1')).toBeVisible()
  expect(seen.approves).toBe(1)
})
