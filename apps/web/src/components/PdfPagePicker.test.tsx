import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PAGES } from '../lib/pdf-pages'

const pdf = {
  numPages: 3,
  render: vi.fn<(i: number, c: HTMLCanvasElement, b: number) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  destroy: vi.fn(() => Promise.resolve()),
}

class PdfOpenError extends Error {
  constructor(readonly code: 'password' | 'invalid') {
    super(code)
  }
}
const openPdf = vi.fn<(file: File) => Promise<typeof pdf>>(() => Promise.resolve(pdf))
vi.mock('../lib/pdf-document', () => ({
  openPdf: (file: File) => openPdf(file),
  PdfOpenError,
}))

const { PdfPagePicker } = await import('./PdfPagePicker')

const file = new File(['%PDF'], 'plan.pdf', { type: 'application/pdf' })
const other = new File(['%PDF'], 'other.pdf', { type: 'application/pdf' })

function Harness({
  f = file,
  onSelect = () => {},
  onCount = () => {},
  announce = () => {},
}: {
  f?: File
  onSelect?: (i: number) => void
  onCount?: (n: number) => void
  announce?: (t: string) => void
}) {
  const [selected, setSelected] = useState(0)
  return (
    <PdfPagePicker
      file={f}
      selected={selected}
      onSelect={(i) => {
        setSelected(i)
        onSelect(i)
      }}
      onCount={onCount}
      announce={announce}
    />
  )
}

beforeEach(() => {
  pdf.numPages = 3
  pdf.render.mockClear()
  pdf.destroy.mockClear()
  openPdf.mockReset()
  openPdf.mockResolvedValue(pdf)
})

describe('PdfPagePicker', () => {
  it('lists every page as a named radio, the first one selected', async () => {
    const onCount = vi.fn()
    render(<Harness onCount={onCount} />)
    const group = await screen.findByRole('radiogroup', { name: 'Plan page' })
    const radios = screen.getAllByRole('radio')
    expect(group).toContainElement(radios[0]!)
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Page 1 of 3',
      'Page 2 of 3',
      'Page 3 of 3',
    ])
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(onCount).toHaveBeenCalledWith(3)
  })

  it('selects a page on click', async () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Page 2 of 3' }))
    expect(onSelect).toHaveBeenCalledWith(1)
    expect(screen.getByRole('radio', { name: 'Page 2 of 3' })).toBeChecked()
  })

  it('moves and selects with the arrows, Home and End, with a single tab stop', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const radio = (n: number) => screen.getByRole('radio', { name: `Page ${n} of 3` })
    await screen.findByRole('radiogroup')
    expect(screen.getAllByRole('radio').filter((r) => r.tabIndex === 0)).toHaveLength(1)
    radio(1).focus()
    await user.keyboard('{ArrowRight}')
    expect(radio(2)).toHaveFocus()
    expect(radio(2)).toBeChecked()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(radio(1)).toHaveFocus() // wraps around
    await user.keyboard('{ArrowLeft}')
    expect(radio(3)).toHaveFocus()
    await user.keyboard('{Home}')
    expect(radio(1)).toBeChecked()
    await user.keyboard('{End}')
    expect(radio(3)).toBeChecked()
  })

  it('draws the thumbnails in page order, one at a time', async () => {
    render(<Harness />)
    await waitFor(() => expect(pdf.render).toHaveBeenCalledTimes(3))
    expect(pdf.render.mock.calls.map((c) => c[0])).toEqual([0, 1, 2])
    expect(pdf.render.mock.calls[0]![1]).toBeInstanceOf(HTMLCanvasElement)
  })

  it('shows nothing for a one-page PDF', async () => {
    pdf.numPages = 1
    const onCount = vi.fn()
    render(<Harness onCount={onCount} />)
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(1))
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(pdf.render).not.toHaveBeenCalled()
  })

  it('caps long documents and says so', async () => {
    pdf.numPages = MAX_PAGES + 20
    render(<Harness />)
    await screen.findByRole('radiogroup')
    expect(screen.getAllByRole('radio')).toHaveLength(MAX_PAGES)
    expect(
      screen.getByText(new RegExp(`first ${MAX_PAGES} of ${MAX_PAGES + 20} pages`)),
    ).toBeVisible()
  })

  it.each([
    ['password', /password/i],
    ['invalid', /can.t be read/i],
  ] as const)('explains a %s PDF without breaking the screen', async (code, text) => {
    openPdf.mockRejectedValue(new PdfOpenError(code))
    const announce = vi.fn()
    const onCount = vi.fn()
    render(<Harness announce={announce} onCount={onCount} />)
    expect(await screen.findByText(text)).toBeVisible()
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(text))
    expect(onCount).toHaveBeenCalledWith(0)
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('destroys the document on unmount', async () => {
    const { unmount } = render(<Harness />)
    await screen.findByRole('radiogroup')
    unmount()
    expect(pdf.destroy).toHaveBeenCalledTimes(1)
  })

  it('destroys the document of the previous file when the file changes', async () => {
    const { rerender } = render(<Harness f={file} />)
    await screen.findByRole('radiogroup')
    rerender(<Harness f={other} />)
    await waitFor(() => expect(openPdf).toHaveBeenCalledWith(other))
    await waitFor(() => expect(pdf.destroy).toHaveBeenCalledTimes(1))
  })

  it('destroys a document that finishes opening after the unmount', async () => {
    let finish: (p: typeof pdf) => void = () => {}
    openPdf.mockReturnValue(new Promise((r) => (finish = r)))
    const { unmount } = render(<Harness />)
    unmount()
    finish(pdf)
    await waitFor(() => expect(pdf.destroy).toHaveBeenCalledTimes(1))
    expect(pdf.render).not.toHaveBeenCalled()
  })

  it('keeps a page selectable when its thumbnail fails', async () => {
    pdf.render.mockRejectedValueOnce(new Error('bad page'))
    render(<Harness />)
    expect(await screen.findByText('No preview')).toBeVisible()
    expect(screen.getByRole('radio', { name: 'Page 1 of 3' })).toBeEnabled()
    await waitFor(() => expect(pdf.render).toHaveBeenCalledTimes(3))
  })
})
