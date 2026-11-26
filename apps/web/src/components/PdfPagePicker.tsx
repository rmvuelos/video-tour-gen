import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import checkIcon from '../assets/icons/check.svg'
import { openPdf, PdfOpenError, type PdfDoc } from '../lib/pdf-document'
import { clampPage, MAX_PAGES, pageLabel, visiblePages } from '../lib/pdf-pages'
import { Card } from './ui/Card'
import { Icon } from './ui/Icon'

/** Resolution of a thumbnail's longest side (twice the tile, for sharp screens). */
const THUMB_PX = 224

type Load =
  { status: 'loading' } | { status: 'ready'; pdf: PdfDoc } | { status: 'error'; text: string }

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
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set())
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const radios = useRef<(HTMLButtonElement | null)[]>([])
  const labelId = useId()
  const latest = useRef({ onCount, announce })
  useEffect(() => {
    latest.current = { onCount, announce }
  })

  useEffect(() => {
    let cancelled = false
    let opened: PdfDoc | undefined
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new file starts a new load
    setLoad({ status: 'loading' })
    setFailed(new Set())
    openPdf(file).then(
      (pdf) => {
        opened = pdf
        if (cancelled) return void pdf.destroy()
        latest.current.onCount(pdf.numPages)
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
  const shown = pdf ? visiblePages(pdf.numPages) : 0
  const showPicker = !!pdf && pdf.numPages > 1

  useEffect(() => {
    if (!pdf || pdf.numPages < 2) return
    let cancelled = false
    void (async () => {
      for (let i = 0; i < visiblePages(pdf.numPages) && !cancelled; i++) {
        const canvas = canvases.current[i]
        if (!canvas) continue
        try {
          await pdf.render(i, canvas, THUMB_PX)
        } catch {
          // The page stays selectable; its tile says there is no preview.
          if (!cancelled) setFailed((f) => new Set(f).add(i))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [pdf])

  if (load.status === 'error') {
    return <p className="text-caption text-fg-muted">{load.text}</p>
  }
  if (load.status === 'loading') {
    return <p className="text-caption text-fg-muted">Reading the PDF pages…</p>
  }
  if (!pdf || !showPicker) return null

  const current = clampPage(selected, pdf.numPages)

  function move(event: KeyboardEvent, from: number) {
    const last = shown - 1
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
        <p className="text-caption text-fg-muted">
          This PDF has {pdf.numPages} pages. Choose the one with the floor plan.
        </p>
      </div>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="grid grid-cols-[repeat(auto-fill,minmax(var(--spacing-page-thumb),1fr))] gap-3"
      >
        {Array.from({ length: shown }, (_, i) => {
          const on = i === current
          return (
            <button
              key={i}
              ref={(el) => {
                radios.current[i] = el
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={pageLabel(i, pdf.numPages)}
              tabIndex={on ? 0 : -1}
              onClick={() => onSelect(i)}
              onKeyDown={(e) => move(e, i)}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-control text-caption"
            >
              <span
                className={`relative flex h-page-thumb w-full items-center justify-center overflow-hidden rounded-control border-2 bg-tile ${on ? 'border-fg bg-selected' : 'border-line'}`}
              >
                <canvas
                  ref={(el) => {
                    canvases.current[i] = el
                  }}
                  aria-hidden="true"
                  className="size-full object-contain"
                />
                {failed.has(i) && <span className="absolute text-fg-muted">No preview</span>}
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
      {pdf.numPages > MAX_PAGES && (
        <p className="text-caption text-fg-muted">
          Showing the first {MAX_PAGES} of {pdf.numPages} pages. For a later page, save it as its
          own PDF or image and add that instead.
        </p>
      )}
    </Card>
  )
}
