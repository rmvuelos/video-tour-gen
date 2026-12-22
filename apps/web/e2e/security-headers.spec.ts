import { expect, test, type Page } from '@playwright/test'
import { cleanFlatJson, mockStep02 } from './fixtures/step02'

// The headers of `vite preview` (src/lib/security-headers.ts) reach the browser, and the editor and
// the 3D tour with its GLB/ZIP export run under that CSP without a single violation. Uploading a PDF
// (pdf.js worker) and the real stack are covered by the @stack job.
test.skip(!!process.env['E2E_SUPABASE'], 'these specs mock Supabase and the API')

/** Records every CSP violation of the page, whichever the directive. */
async function watchViolations(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __csp: string[] }).__csp = seen
    document.addEventListener('securitypolicyviolation', (e) =>
      seen.push(
        `${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`,
      ),
    )
  })
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)
}

test('serves the security headers on the document', async ({ page }) => {
  const response = await page.goto('/')
  const headers = response!.headers()
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  expect(headers['x-frame-options']).toBe('DENY')
  expect(headers['permissions-policy']).toContain('camera=()')
  const csp = headers['content-security-policy']!
  expect(csp).toContain("default-src 'self'")
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).toMatch(/connect-src [^;]*http:\/\/127\.0\.0\.1:55421/)
  expect(csp).toMatch(/connect-src [^;]*http:\/\/127\.0\.0\.1:58000/)
  expect(csp).not.toContain('unsafe-eval')
})

test('the CSP is enforced: an injected inline script is blocked and reported', async ({ page }) => {
  const violations = await watchViolations(page)
  await page.goto('/')
  await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.__pwned = true'
    document.head.append(script)
  })
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false)
  expect((await violations()).every((v) => v.startsWith('script-src'))).toBe(true)
  expect(await violations()).not.toHaveLength(0)
})

test('the editor, the 3D tour and the GLB and ZIP exports raise no CSP violation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const violations = await watchViolations(page)
  const consoleErrors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  await mockStep02(page, { status: 'approved', draft: cleanFlatJson() })
  await page.goto('/projects/p1')
  await expect(page.getByRole('application', { name: 'Floor plan' })).toBeVisible()
  await expect(page.locator('svg image').first()).toBeVisible()

  await page.getByRole('button', { name: 'Open 3D tour' }).click()
  await expect(page.getByRole('img', { name: /3D view of the floor plan/ })).toBeVisible()
  for (const name of ['Download GLB', 'Download ZIP']) {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name }).click()
    await download
  }

  expect(await violations()).toEqual([])
  expect(consoleErrors.filter((t) => /Content Security Policy/i.test(t))).toEqual([])
})
