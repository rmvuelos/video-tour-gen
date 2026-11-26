import { beforeEach, describe, expect, it, vi } from 'vitest'

class PasswordException extends Error {}
class InvalidPDFException extends Error {}
class RenderingCancelledException extends Error {}

const doc = {
  numPages: 2,
  getPage: vi.fn(),
}
const getDocument = vi.fn()
const GlobalWorkerOptions = { workerSrc: '' }

vi.mock('pdfjs-dist', () => ({
  getDocument: (...args: unknown[]) => getDocument(...args) as unknown,
  GlobalWorkerOptions,
  PasswordException,
  InvalidPDFException,
  RenderingCancelledException,
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/assets/worker.js' }))

const { openPdf, PdfOpenError } = await import('./pdf-document')

const file = new File(['%PDF-1.4'], 'plan.pdf', { type: 'application/pdf' })

beforeEach(() => {
  getDocument.mockReset()
  doc.getPage.mockReset()
})

describe('openPdf', () => {
  it('opens the bytes locally, with the bundled worker and nothing remote', async () => {
    getDocument.mockReturnValue({ promise: Promise.resolve(doc), destroy: vi.fn() })
    const pdf = await openPdf(file)
    expect(pdf.numPages).toBe(2)
    expect(GlobalWorkerOptions.workerSrc).toBe('/assets/worker.js')
    const options = getDocument.mock.calls[0]![0] as Record<string, unknown>
    expect(options['cMapUrl']).toBeUndefined()
    expect(options['standardFontDataUrl']).toBeUndefined()
    expect(options['data']).toBeInstanceOf(Uint8Array)
    expect(options['url']).toBeUndefined()
    expect(options['maxImageSize']).toBe(64_000_000)
    expect(options['canvasMaxAreaInBytes']).toBe(256_000_000)
    expect(options['disableAutoFetch']).toBe(true)
  })

  it('destroys the loading task, which frees the worker and the document', async () => {
    const destroy = vi.fn(() => Promise.resolve())
    getDocument.mockReturnValue({ promise: Promise.resolve(doc), destroy })
    const pdf = await openPdf(file)
    await pdf.destroy()
    expect(destroy).toHaveBeenCalled()
  })

  it.each([
    [new PasswordException('locked'), 'password'],
    [new InvalidPDFException('bad'), 'invalid'],
    [new Error('anything else'), 'invalid'],
  ])('reports %s as %s and destroys the task', async (error, code) => {
    const destroy = vi.fn()
    getDocument.mockReturnValue({ promise: Promise.reject(error), destroy })
    await expect(openPdf(file)).rejects.toMatchObject({ code })
    await expect(openPdf(file)).rejects.toBeInstanceOf(PdfOpenError)
    expect(destroy).toHaveBeenCalledTimes(2)
  })

  function openWithPage(over: { promise?: Promise<void>; width?: number; height?: number } = {}) {
    const cancel = vi.fn()
    const render = vi.fn(() => ({ promise: over.promise ?? Promise.resolve(), cancel }))
    const cleanup = vi.fn()
    const getViewport = vi.fn(({ scale }: { scale: number }) => ({
      width: (over.width ?? 400) * scale,
      height: (over.height ?? 200) * scale,
    }))
    doc.getPage.mockResolvedValue({ getViewport, render, cleanup })
    getDocument.mockReturnValue({ promise: Promise.resolve(doc), destroy: vi.fn() })
    return { render, cleanup, cancel }
  }

  it('renders a page into a canvas scaled to fit the box, then frees the page', async () => {
    const { render, cleanup } = openWithPage()
    const canvas = document.createElement('canvas')
    const pdf = await openPdf(file)
    await pdf.render(1, canvas, 100, new AbortController().signal)
    expect(doc.getPage).toHaveBeenCalledWith(2)
    expect(canvas.width).toBe(100)
    expect(canvas.height).toBe(50)
    expect(render).toHaveBeenCalled()
    expect(cleanup).toHaveBeenCalled()
  })

  it('survives a page with a zero-size MediaBox', async () => {
    openWithPage({ width: 0, height: 0 })
    const canvas = document.createElement('canvas')
    const pdf = await openPdf(file)
    await pdf.render(0, canvas, 100, new AbortController().signal)
    expect(canvas.width).toBe(1)
    expect(canvas.height).toBe(1)
  })

  it('cancels the drawing when aborted and ignores the cancellation', async () => {
    let finish: () => void = () => {}
    const { cancel, cleanup } = openWithPage({
      promise: new Promise<void>(
        (_, reject) => (finish = () => reject(new RenderingCancelledException())),
      ),
    })
    const pdf = await openPdf(file)
    const ctl = new AbortController()
    const drawing = pdf.render(0, document.createElement('canvas'), 100, ctl.signal)
    await vi.waitFor(() => expect(doc.getPage).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    ctl.abort()
    expect(cancel).toHaveBeenCalled()
    finish()
    await expect(drawing).resolves.toBeUndefined()
    expect(cleanup).toHaveBeenCalled()
  })

  it('does not even load a page when already aborted', async () => {
    openWithPage()
    const pdf = await openPdf(file)
    const ctl = new AbortController()
    ctl.abort()
    await pdf.render(0, document.createElement('canvas'), 100, ctl.signal)
    expect(doc.getPage).not.toHaveBeenCalled()
  })

  it('still reports a real rendering error', async () => {
    openWithPage({ promise: Promise.reject(new Error('boom')) })
    const pdf = await openPdf(file)
    await expect(
      pdf.render(0, document.createElement('canvas'), 100, new AbortController().signal),
    ).rejects.toThrow('boom')
  })
})
