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
  await expect(inspector.getByLabel('Name')).toHaveValue('Dormitorio')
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

test('/dev/preflight: Alt + arrow moves the view without dragging', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  const svg = canvas.locator('svg').first()
  const x = async () => Number((await svg.getAttribute('viewBox'))!.split(' ')[0])
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await canvas.focus()
  const before = await x()
  await page.keyboard.press('Alt+ArrowRight')
  expect(await x()).toBeGreaterThan(before)
  await page.getByRole('button', { name: 'Pan left' }).click()
  expect(await x()).toBeCloseTo(before, 3)
})

test('/dev/preflight: Tab enters and leaves the canvas in two presses', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  await canvas.focus()
  await page.keyboard.press('Tab') // the one element in the tab order
  await expect(canvas.locator('[data-plan-item]:focus')).toHaveCount(1)
  await page.keyboard.press('Tab') // out of the canvas, to the controls
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(canvas).toBeFocused()
})

test('/dev/preflight: widening the window with Details open leaves a usable editor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto('/dev/preflight')
  await page.getByRole('button', { name: 'Details' }).click()
  await expect(page.getByRole('dialog', { name: 'Details' })).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Inspector' })).toBeVisible()
  await page.getByRole('button', { name: 'Zoom in' }).click() // not inert
})

test('/dev/preflight: at 320 px nothing scrolls sideways and the chips sit below the plan', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  await expect(canvas).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const plan = (await canvas.boundingBox())!
  const chip = (await page
    .getByText(/to review|Nothing to review/)
    .first()
    .boundingBox())!
  expect(chip.y).toBeGreaterThanOrEqual(plan.y + plan.height - 1)
})

test('/dev/preflight: at 1280 the two chips share one row over the plan', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/dev/preflight')
  const review = (await page.getByText('4 items to review').boundingBox())!
  const photos = (await page.getByText('3 / 3 photos assigned').boundingBox())!
  expect(Math.abs(review.y - photos.y)).toBeLessThan(4)
})

test('/dev/preflight: with the keyboard only, select a wall, move it, delete it and undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  const wall = canvas.getByRole('button', { name: /^Wall 1, 8\.00 m/ })
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await canvas.focus()
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight') // 3 rooms, then the first wall
  await expect(wall).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(inspector.getByLabel('Start x (m)')).toHaveValue('0.00')
  await page.keyboard.press('ArrowRight') // moves the selected wall, not the focus
  await expect(inspector.getByLabel('Start x (m)')).toHaveValue('0.05')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(inspector.getByLabel('Start x (m)')).toHaveValue('0.55')
  await page.keyboard.press('Delete')
  await expect(inspector.getByRole('heading', { name: 'Scene' })).toBeVisible()
  await expect(wall).toHaveCount(0)
  await expect(canvas).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(wall).toHaveCount(1)
})

test('/dev/preflight: draw a wall with the mouse, edit its thickness and undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  const inspector = page.getByRole('region', { name: 'Inspector' })
  const box = (await canvas.boundingBox())!
  await canvas.focus()
  await page.keyboard.press('w')
  await expect(page.getByRole('button', { name: 'Wall', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.15)
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.15)
  await page.keyboard.press('Escape') // finishes the chain
  await expect(page.getByRole('status')).toContainText('Wall finished')
  await expect(canvas.getByRole('button', { name: /^Wall 7, / })).toBeVisible()
  await expect(inspector.getByRole('heading', { name: 'Wall' })).toBeVisible()
  const thickness = inspector.getByLabel('Thickness (m)')
  await expect(thickness).toHaveValue('0.20')
  await thickness.fill('0.3')
  await thickness.press('Enter')
  await expect(thickness).toHaveValue('0.30')
  await canvas.focus()
  await page.keyboard.press('Control+z')
  await expect(thickness).toHaveValue('0.20')
  await page.keyboard.press('Control+z')
  await expect(canvas.getByRole('button', { name: /^Wall 7, / })).toHaveCount(0)
})

test('/dev/preflight: with the keyboard only, add a wall from the inspector', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.locator('summary', { hasText: 'Add wall' }).click()
  for (const [label, value] of [
    ['From x (m)', '0'],
    ['From y (m)', '6'],
    ['To x (m)', '8'],
    ['To y (m)', '6'],
  ]) {
    await inspector.getByLabel(label!).fill(value!)
  }
  await inspector.getByLabel('To y (m)').press('Enter')
  await expect(inspector.getByRole('heading', { name: 'Wall' })).toBeFocused()
  await expect(inspector.getByLabel('Length (m)')).toHaveValue('8.00')
  await expect(page.getByRole('status')).toContainText('Wall added, 8.00 m')
})

test('/dev/preflight: add a door with the mouse and a window from the inspector, then undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  const inspector = page.getByRole('region', { name: 'Inspector' })
  const doors = canvas.getByRole('button', { name: /^Door on wall 1, / })
  await expect(canvas).toBeVisible()
  const before = await doors.count()
  const wall = (await canvas.getByRole('button', { name: /^Wall 1, 8\.00 m/ }).boundingBox())!
  await canvas.focus()
  await page.keyboard.press('d')
  await page.mouse.click(wall.x + wall.width / 2, wall.y + wall.height / 2)
  await expect(page.getByRole('status')).toContainText('Door added')
  await expect(doors).toHaveCount(before + 1)
  await expect(inspector.getByRole('heading', { name: 'Door' })).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(doors).toHaveCount(before)
  await expect(page.getByRole('status')).toContainText('Undone: opening added')
  // and with the keyboard: select the wall in the inspector and add a window
  await inspector.locator('summary', { hasText: 'All elements' }).click()
  await inspector.getByRole('button', { name: 'Wall 1, 8.00 m' }).click()
  await inspector.getByRole('button', { name: 'Add window' }).click()
  await expect(inspector.getByRole('heading', { name: 'Window' })).toBeFocused()
})

test('/dev/preflight: the tour start is placed and turned by dragging, and edited with numbers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const canvas = page.getByRole('application', { name: 'Floor plan' })
  const inspector = page.getByRole('region', { name: 'Inspector' })
  const living = (await canvas.getByRole('button', { name: /^Room Salón/ }).boundingBox())!
  const [x, y] = [living.x + living.width / 2, living.y + living.height / 2]
  await canvas.focus()
  await page.keyboard.press('t')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 80) // up on the screen is 90 degrees
  await page.mouse.up()
  await expect(page.getByRole('status')).toContainText('Tour start set, looking at 90°')
  // placing it selects it: its fields are already in the inspector
  await expect(inspector.getByRole('heading', { name: 'Tour start' })).toBeVisible()
  await expect(inspector.getByLabel('Direction (°)')).toHaveValue('90.00')
  await inspector.getByLabel('Direction (°)').fill('180')
  await inspector.getByLabel('Direction (°)').press('Enter')
  await expect(inspector.getByLabel('Direction (°)')).toHaveValue('180.00')
})

for (const [width, height] of [
  [1280, 800],
  [390, 800],
] as const) {
  test(`/dev/preflight: at ${width} the actions footer overlaps no field`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/dev/preflight')
    const canvas = page.getByRole('application', { name: 'Floor plan' })
    await canvas
      .getByRole('button', { name: /^Door on wall 1, / })
      .first()
      .focus()
    await page.keyboard.press('Enter')
    if (width < 1280) await page.getByRole('button', { name: 'Details' }).click()
    const inspector = page.getByRole('region', { name: 'Inspector' })
    const footer = inspector.locator('[data-inspector-footer]')
    await expect(footer).toBeVisible()
    const bar = (await footer.boundingBox())!
    const zone = (await inspector.locator('[data-inspector-fields]').boundingBox())!
    expect(zone.y + zone.height).toBeLessThanOrEqual(bar.y + 1)
    expect(bar.y + bar.height).toBeLessThanOrEqual(height)
    // the last field, reached with the keyboard, is scrolled into the zone and not under the bar
    const last = inspector.locator('input:visible').last()
    await last.focus()
    const field = (await last.boundingBox())!
    expect(field.y + field.height).toBeLessThanOrEqual(bar.y + 1)
  })
}

test('/dev/preflight: set the scale with the keyboard only, then undo it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  const row = inspector.getByRole('button', { name: /^Scale, 1 m = 250 px/ })
  await row.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Set the scale' })
  await expect(dialog).toBeVisible()
  await dialog.getByText('Enter the ends in pixels').click()
  for (const [label, value] of [
    [/^Point A x/, '200'],
    [/^Point A y/, '1100'],
    [/^Point B x/, '1200'],
    [/^Point B y/, '1100'],
    [/^Length/, '5'],
  ] as const) {
    await dialog.getByLabel(label).fill(value)
  }
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  const scaled = inspector.getByRole('button', { name: /^Scale, 1 m = 200 px · from reference/ })
  await expect(scaled).toBeFocused()
  await expect(page.getByRole('status')).toContainText('Scale set: 1 m = 200 px')
  await page.getByRole('application', { name: 'Floor plan' }).focus()
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('status')).toContainText('Undone: scale changed')
  await expect(inspector.getByRole('button', { name: /^Scale, 1 m = 250 px/ })).toBeVisible()
})

test('/dev/preflight: calibrate by choosing a wall, with the keyboard only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.getByRole('button', { name: /^Scale, 1 m = 250 px/ }).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Set the scale' })
  const wall = dialog.getByLabel('Wall of the plan')
  await wall.focus()
  await page.keyboard.press('ArrowDown') // Wall 1, 8.00 m now
  await expect(wall).toHaveValue('0')
  await dialog.getByLabel(/^Length/).fill('10')
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(
    inspector.getByRole('button', { name: /^Scale, 1 m = 200 px · from reference/ }),
  ).toBeFocused()
  await expect(page.getByRole('status')).toContainText('Scale set: 1 m = 200 px')
})

test('/dev/preflight: confirm a pending item with the keyboard and undo it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.locator('summary', { hasText: 'To review' }).focus()
  await page.keyboard.press('Enter') // opens the list
  const first = inspector.getByRole('button', { name: 'Confirm Window on wall 3' })
  await first.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('3 items to review')).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Confirmed: Window on wall 3. 3 items left')
  // the focus moved to the row that took its place
  await expect(
    inspector.getByRole('button', { name: 'Confirm Name of room Dormitorio' }),
  ).toBeFocused()
  await page.getByRole('application', { name: 'Floor plan' }).focus()
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('status')).toContainText('Undone: confirmed')
  await expect(page.getByText('4 items to review')).toBeVisible()
})

test('/dev/preflight: assign a photo to a room with the keyboard and undo it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dev/preflight')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.locator('summary', { hasText: 'Photos' }).focus()
  await page.keyboard.press('Enter')
  await expect(inspector.locator('img')).toHaveCount(3) // the thumbnails
  const room = inspector.getByRole('combobox', { name: 'Room of photo 3' })
  await expect(room).toHaveValue('r_bath')
  await room.focus()
  await room.selectOption({ label: 'No room' })
  await expect(page.getByText('2 / 3 photos assigned', { exact: true })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Photo 3 has no room. 2 / 3')
  await expect(room).toBeFocused()
  await page.getByRole('application', { name: 'Floor plan' }).focus()
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('status')).toContainText('Undone: photo assignment changed')
  await expect(page.getByText('3 / 3 photos assigned', { exact: true })).toBeVisible()
  await expect(room).toHaveValue('r_bath')
})
