import { beforeEach, describe, expect, it, vi } from 'vitest'

class PasswordException extends Error {}
class InvalidPDFException extends Error {}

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
  ])('reports %s as %s', async (error, code) => {
    getDocument.mockReturnValue({ promise: Promise.reject(error), destroy: vi.fn() })
    await expect(openPdf(file)).rejects.toMatchObject({ code })
    await expect(openPdf(file)).rejects.toBeInstanceOf(PdfOpenError)
  })

  it('renders a page into a canvas scaled to fit the box, then frees the page', async () => {
    const render = vi.fn(() => ({ promise: Promise.resolve() }))
    const cleanup = vi.fn()
    const getViewport = vi.fn(({ scale }: { scale: number }) => ({
      width: 400 * scale,
      height: 200 * scale,
    }))
    doc.getPage.mockResolvedValue({ getViewport, render, cleanup })
    getDocument.mockReturnValue({ promise: Promise.resolve(doc), destroy: vi.fn() })
    const canvas = document.createElement('canvas')
    const pdf = await openPdf(file)
    await pdf.render(1, canvas, 100)
    expect(doc.getPage).toHaveBeenCalledWith(2)
    expect(canvas.width).toBe(100)
    expect(canvas.height).toBe(50)
    expect(render).toHaveBeenCalled()
    expect(cleanup).toHaveBeenCalled()
  })
})
