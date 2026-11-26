import type { PDFDocumentProxy } from 'pdfjs-dist'

/** `password`: needs one; `invalid`: not a readable PDF (corrupt, truncated or not a PDF). */
export class PdfOpenError extends Error {
  constructor(readonly code: 'password' | 'invalid') {
    super(code)
  }
}

export type PdfDoc = {
  numPages: number
  /** Draws page `index` (0-based) into `canvas`, scaled to fit a `box` x `box` square. */
  render: (index: number, canvas: HTMLCanvasElement, box: number) => Promise<void>
  destroy: () => Promise<void>
}

/**
 * Opens a PDF from the bytes of a local file. pdf.js is loaded on demand, so it is not in the
 * first bundle; its worker is a Vite asset of this origin (no CDN). Since v6 pdf.js has no eval
 * path (the `isEvalSupported` option of CVE-2024-4367 is gone: the builds contain no `new
 * Function`). No remote fonts, cmaps or range requests are configured: nothing leaves the browser.
 */
export async function openPdf(file: File): Promise<PdfDoc> {
  const [pdfjs, { default: workerSrc }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    disableAutoFetch: true,
    disableStream: true,
    enableXfa: false,
  })
  let pdf: PDFDocumentProxy
  try {
    pdf = await task.promise
  } catch (e) {
    void task.destroy()
    throw new PdfOpenError(e instanceof pdfjs.PasswordException ? 'password' : 'invalid')
  }
  return {
    numPages: pdf.numPages,
    async render(index, canvas, box) {
      const page = await pdf.getPage(index + 1)
      try {
        const natural = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: box / Math.max(natural.width, natural.height) })
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        await page.render({ canvas, viewport }).promise
      } finally {
        page.cleanup()
      }
    },
    // The loading task owns the worker and the document: destroying it frees both.
    destroy: () => task.destroy(),
  }
}
