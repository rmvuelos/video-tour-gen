import type { Page } from '@playwright/test'

/**
 * A valid PNG or JPEG of one flat color, encoded by the browser's own canvas: no binary fixture
 * and no dependency. `page` only provides the browser context (any page works).
 */
export async function makeImage(page: Page, type: 'image/png' | 'image/jpeg', color: string) {
  const bytes = await page.evaluate(
    async ([mime, fill]) => {
      const canvas = new OffscreenCanvas(64, 48)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = fill!
      ctx.fillRect(0, 0, 64, 48)
      const blob = await canvas.convertToBlob({ type: mime! })
      return Array.from(new Uint8Array(await blob.arrayBuffer()))
    },
    [type, color],
  )
  return Buffer.from(bytes)
}
