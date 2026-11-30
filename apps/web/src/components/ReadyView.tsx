import { useCallback, useEffect, useRef, useState } from 'react'
import { formatBytes } from '../lib/format-bytes'
import { useResign } from '../lib/use-resign'
import { listFiles, type ProjectFile } from '../lib/uploads'
import { Alert } from './ui/Alert'
import { Card } from './ui/Card'
import { Thumb } from './ui/Thumb'

type Files = { files: ProjectFile[] } | { error: true } | null

const KIND_LABEL = { plan: 'Floor plan', photo: 'Photo' }

/** The plan first, then the photos (the order of the upload screen). */
const inScreenOrder = (files: ProjectFile[]) => [
  ...files.filter((f) => f.kind === 'plan'),
  ...files.filter((f) => f.kind === 'photo'),
]

/**
 * The result of the ingest: every file with its signed thumbnail, name and status. The heading
 * takes the focus (no next step exists yet) so the change is announced. Thumbnails are
 * decoration (`alt=""`): the file name is always next to them.
 */
export function ReadyView({ projectId }: { projectId: string }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  const [state, setState] = useState<Files>(null)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    listFiles(projectId, controller.signal).then(
      ({ files }) => !controller.signal.aborted && setState({ files }),
      // A silent re-sign keeps what is on screen; only the first read shows an error.
      () => !controller.signal.aborted && setState((s) => s ?? { error: true }),
    )
    return () => controller.abort()
  }, [projectId, reads])

  const onThumbError = useResign(useCallback(() => setReads((n) => n + 1), []))

  return (
    <div className="flex flex-col gap-section">
      <h2 ref={heading} tabIndex={-1} className="text-title-sm font-semibold outline-none">
        Your files are ready
      </h2>
      {state && 'error' in state && (
        <Alert
          tone="error"
          action={{
            label: 'Try again',
            onClick: () => {
              setState(null)
              setReads((n) => n + 1)
            },
          }}
        >
          We could not load your files.
        </Alert>
      )}
      {state && 'files' in state && (
        <ul role="list" aria-label="Your files" className="flex max-w-xl flex-col gap-3">
          {inScreenOrder(state.files).map((f) => (
            <li key={f.id}>
              <Card className="flex items-center gap-4 p-4">
                <Thumb src={f.thumb_url ?? undefined} onError={onThumbError} />
                <div className="min-w-0 flex-1">
                  <p title={f.filename} className="truncate text-body font-medium">
                    {f.filename}
                  </p>
                  <p className="text-caption text-fg-muted">
                    {KIND_LABEL[f.kind]} <span aria-hidden="true">·</span> {formatBytes(f.size)}{' '}
                    <span aria-hidden="true">·</span>{' '}
                    {f.status === 'valid' ? 'Ready' : 'Not checked'}
                  </p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
