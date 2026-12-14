import { useCallback, useEffect, useRef, useState } from 'react'
import { formatBytes } from '../lib/format-bytes'
import { useResign } from '../lib/use-resign'
import { listFiles, type ProjectFile } from '../lib/uploads'
import { Alert } from './ui/Alert'
import { Card } from './ui/Card'
import { Thumb } from './ui/Thumb'

type Files = { files: ProjectFile[] } | { error: true } | null

const KIND_LABEL = { plan: 'Floor plan', photo: 'Photo' }
const STATUS_TEXT = {
  valid: 'Ready',
  invalid: 'Needs fixing',
  pending: 'Not checked yet',
  uploaded: 'Not checked yet',
}

/** The plan first, then the photos (the order of the upload screen). */
const inScreenOrder = (files: ProjectFile[]) => [
  ...files.filter((f) => f.kind === 'plan'),
  ...files.filter((f) => f.kind === 'photo'),
]

/** A dot for the eyes, a comma for screen readers. */
const Sep = () => (
  <>
    <span aria-hidden="true"> · </span>
    <span className="sr-only">, </span>
  </>
)

/**
 * The result of the ingest: every file with its signed thumbnail, name and status. Thumbnails are
 * decoration (`alt=""`): the file name is always next to them. The heading (which takes the focus,
 * as no next step exists yet) shows once the files are there, so it never sits next to an error.
 * State starts fresh per project because the page renders this with `key={project.id}`.
 */
export function ReadyView({ projectId }: { projectId: string }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [state, setState] = useState<Files>(null)
  const [reads, setReads] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const loaded = !!state && 'files' in state

  useEffect(() => {
    const controller = new AbortController()
    listFiles(projectId, controller.signal).then(
      ({ files }) => {
        if (controller.signal.aborted) return
        setState({ files })
        setRetrying(false)
      },
      () => {
        if (controller.signal.aborted) return
        // A silent re-sign keeps what is on screen; only the first read shows an error.
        setState((s) => s ?? { error: true })
        setRetrying(false)
      },
    )
    return () => controller.abort()
  }, [projectId, reads])

  // Once the list is there (first time, or after Try again) the heading takes the focus.
  useEffect(() => {
    if (loaded) heading.current?.focus()
  }, [loaded])

  const onThumbError = useResign(useCallback(() => setReads((n) => n + 1), []))
  const tryAgain = () => {
    if (retrying) return
    setRetrying(true)
    setReads((n) => n + 1)
  }

  // One live region: the loading text for the eyes, then the result for assistive tech.
  // An error announces itself through its alert, so the region stays empty then.
  let text = ''
  if (!state) text = 'Loading your files…'
  else if ('files' in state)
    text = `${state.files.length} ${state.files.length === 1 ? 'file' : 'files'}`

  return (
    <div className="flex flex-col gap-section">
      <p role="status" className={loaded ? 'sr-only' : 'text-body text-fg-muted'}>
        {text}
      </p>
      {state && 'error' in state && (
        <Alert tone="error" action={{ label: 'Try again', busy: retrying, onClick: tryAgain }}>
          We could not load your files.
        </Alert>
      )}
      {state && 'files' in state && (
        <>
          <h2 ref={heading} tabIndex={-1} className="text-title-sm font-semibold outline-none">
            Your files are ready
          </h2>
          <ul role="list" aria-label="Your files" className="flex max-w-xl flex-col gap-3">
            {inScreenOrder(state.files).map((f) => (
              <li key={f.id}>
                <Card className="flex items-center gap-4 p-4">
                  <Thumb
                    src={f.thumb_url ?? undefined}
                    onError={onThumbError}
                    contain={f.kind === 'plan'}
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      title={f.filename}
                      className="text-body font-medium [overflow-wrap:anywhere]"
                    >
                      {f.filename}
                    </p>
                    <p className="text-caption text-fg-muted">
                      {KIND_LABEL[f.kind]}
                      <Sep />
                      {formatBytes(f.size)}
                      <Sep />
                      {STATUS_TEXT[f.status]}
                    </p>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
