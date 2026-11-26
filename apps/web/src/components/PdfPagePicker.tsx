import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import checkIcon from '../assets/icons/check.svg'
import { openPdf, PdfOpenError, type PdfDoc } from '../lib/pdf-document'
import { clampPage, MAX_PDF_PAGES, pageLabel } from '../lib/pdf-pages'
import { Card } from './ui/Card'
import { Icon } from './ui/Icon'

/** Resolution of a thumbnail's longest side (twice the tile, for sharp screens). */
const THUMB_PX = 224

type Load =
  { status: 'loading' } | { status: 'ready'; pdf: PdfDoc } | { status: 'error'; text: string }

const tooLong = (pages: number) =>
  `This PDF has ${pages} pages and the limit is ${MAX_PDF_PAGES}, so it would be rejected. Remove it and add a shorter PDF, or only the plan page.`

const PROBLEMS = {
  password:
    'This PDF is password protected, so its pages cannot be previewed. Page 1 will be used. If that is not the plan, remove the protection and add it again.',
  invalid:
    'This PDF can’t be read, so its pages cannot be previewed. Remove it and add another copy.',
}

/**
 * Page chooser for a PDF floor plan, from the local file (nothing is uploaded or fetched).
 * Hidden for a one-page PDF. No Figma frame: derived from frame 01 (tile, line and selected
 * tokens) with a check badge so the selection is not only a color.
 */
export function PdfPagePicker({
  file,
  selected,
  onSelect,
  onCount,
  announce,
}: {
  file: File
  /** 0-based chosen page. */
  selected: number
  onSelect: (index: number) => void
  /** The page count once known, or 0 when the PDF cannot be read. */
  onCount: (count: number) => void
  announce: (text: string) => void
}) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  // Thumbnails that failed, tied to the document they belong to (a late failure of an old one
  // must not mark the new one).
  const [failed, setFailed] = useState<{ pdf: PdfDoc; pages: ReadonlySet<number> } | null>(null)
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const radios = useRef<(HTMLButtonElement | null)[]>([])
  const labelId = useId()
  const helpId = useId()
  const latest = useRef({ onCount, announce })
  useEffect(() => {
    latest.current = { onCount, announce }
  })

  useEffect(() => {
    let cancelled = false
    let opened: PdfDoc | undefined
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new file starts a new load
    setLoad({ status: 'loading' })
    openPdf(file).then(
      (pdf) => {
        opened = pdf
        if (cancelled) return void pdf.destroy()
        latest.current.onCount(pdf.numPages)
        if (pdf.numPages > MAX_PDF_PAGES) latest.current.announce(tooLong(pdf.numPages))
        else if (pdf.numPages > 1) {
          latest.current.announce(`This PDF has ${pdf.numPages} pages. Choose the plan page.`)
        }
        setLoad({ status: 'ready', pdf })
      },
      (e: unknown) => {
        if (cancelled) return
        const text = PROBLEMS[e instanceof PdfOpenError ? e.code : 'invalid']
        latest.current.onCount(0)
        latest.current.announce(text)
        setLoad({ status: 'error', text })
      },
    )
    return () => {
      cancelled = true
      void opened?.destroy()
    }
  }, [file])

  const pdf = load.status === 'ready' ? load.pdf : undefined
  const pages = pdf?.numPages ?? 0
  const showPicker = pages > 1 && pages <= MAX_PDF_PAGES

  useEffect(() => {
    if (!pdf || !showPicker) return
    const ctl = new AbortController()
    void (async () => {
      for (let i = 0; i < pdf.numPages && !ctl.signal.aborted; i++) {
        const canvas = canvases.current[i]
        if (!canvas) continue
        try {
          await pdf.render(i, canvas, THUMB_PX, ctl.signal)
        } catch {
          // The page stays selectable; its tile and name say there is no preview.
          if (!ctl.signal.aborted) {
            setFailed((f) => ({ pdf, pages: new Set(f?.pdf === pdf ? f.pages : []).add(i) }))
          }
        }
      }
    })()
    return () => ctl.abort()
  }, [pdf, showPicker])

  if (load.status === 'error') {
    return <p className="text-caption text-fg-muted">{load.text}</p>
  }
  if (load.status === 'loading') {
    return <p className="text-caption text-fg-muted">Reading the PDF pages…</p>
  }
  if (pdf && pages > MAX_PDF_PAGES) {
    return <p className="text-caption text-fg-muted">{tooLong(pages)}</p>
  }
  if (!pdf || !showPicker) return null

  const current = clampPage(selected, pages)
  const failedPages = failed?.pdf === pdf ? failed.pages : new Set<number>()

  function move(event: KeyboardEvent, from: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const last = pages - 1
    const to = {
      ArrowRight: from === last ? 0 : from + 1,
      ArrowDown: from === last ? 0 : from + 1,
      ArrowLeft: from === 0 ? last : from - 1,
      ArrowUp: from === 0 ? last : from - 1,
      Home: 0,
      End: last,
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    onSelect(to)
    radios.current[to]?.focus()
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div>
        <p id={labelId} className="text-body font-medium">
          Plan page
        </p>
        <p id={helpId} className="text-caption text-fg-muted">
          This PDF has {pages} pages. Choose the one with the floor plan; page 1 is used if you
          don�t choose.
        </p>
      </div>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-describedby={helpId}
        className="grid grid-cols-[repeat(auto-fill,minmax(var(--spacing-page-thumb),1fr))] gap-3"
      >
        {Array.from({ length: pages }, (_, i) => {
          const on = i === current
          const noPreview = failedPages.has(i)
          return (
            <button
              key={i}
              ref={(el) => {
                radios.current[i] = el
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={noPreview ? `${pageLabel(i)}, no preview` : pageLabel(i)}
              tabIndex={on ? 0 : -1}
              onClick={() => onSelect(i)}
              onKeyDown={(e) => move(e, i)}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-control text-caption"
            >
              <span
                className={`relative flex min-h-page-thumb w-full items-center justify-center overflow-hidden rounded-control border-2 bg-tile ${on ? 'border-fg bg-selected' : 'border-field-border'}`}
              >
                {/* No text alternative: a canvas of the page image (known limitation). */}
                <canvas
                  ref={(el) => {
                    canvases.current[i] = el
                  }}
                  aria-hidden="true"
                  className="max-h-page-thumb w-full object-contain"
                />
                {noPreview && <span className="absolute text-fg-muted">No preview</span>}
                {on && (
                  <span className="absolute top-1 right-1 inline-flex rounded-pill bg-action p-0.5 text-fg-on-action">
                    <Icon src={checkIcon} size="sm" />
                  </span>
                )}
              </span>
              <span aria-hidden="true" className={on ? 'font-medium' : 'text-fg-muted'}>
                {i + 1}
              </span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}
