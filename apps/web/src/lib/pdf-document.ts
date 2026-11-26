import type { PDFDocumentProxy } from 'pdfjs-dist'

/** `password`: needs one; `invalid`: not a readable PDF (corrupt, truncated or not a PDF). */
/** Caps against a PDF that declares a huge image or canvas: ~64 Mpx, 4 bytes each. */
const MAX_IMAGE_PIXELS = 64_000_000

export class PdfOpenError extends Error {
  constructor(readonly code: 'password' | 'invalid') {
    super(code)
  }
}

export type PdfDoc = {
  numPages: number
  /**
   * Draws page `index` (0-based) into `canvas`, scaled to fit a `box` x `box` square. Aborting
   * `signal` cancels the drawing and resolves quietly.
   */
  render: (
    index: number,
    canvas: HTMLCanvasElement,
    box: number,
    signal: AbortSignal,
  ) => Promise<void>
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
    maxImageSize: MAX_IMAGE_PIXELS,
    canvasMaxAreaInBytes: MAX_IMAGE_PIXELS * 4,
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
    async render(index, canvas, box, signal) {
      if (signal.aborted) return
      const page = await pdf.getPage(index + 1)
      try {
        const natural = page.getViewport({ scale: 1 })
        // max(�, 1): a degenerate MediaBox of 0 must not divide by zero.
        const scale = box / Math.max(natural.width, natural.height, 1)
        const viewport = page.getViewport({ scale })
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        const task = page.render({ canvas, viewport })
        const cancel = () => task.cancel()
        signal.addEventListener('abort', cancel, { once: true })
        try {
          await task.promise
        } catch (e) {
          if (!(e instanceof pdfjs.RenderingCancelledException)) throw e
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      } finally {
        page.cleanup()
      }
    },
    // The loading task owns the worker and the document: destroying it frees both.
    destroy: () => task.destroy(),
  }
}
