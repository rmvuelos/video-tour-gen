import { useEffect, useRef, useState } from 'react'
import { formatBytes } from '../lib/format-bytes'
import { listFiles, type ProjectFile } from '../lib/uploads'
import { Alert } from './ui/Alert'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { Thumb } from './ui/Thumb'

/** The files of the project after the analysis: only to look at (D-31). */
export function UploadsReadOnly({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const [files, setFiles] = useState<ProjectFile[] | 'failed' | null>(null)
  const [reads, setReads] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  useEffect(() => {
    const controller = new AbortController()
    listFiles(projectId, controller.signal).then(
      (answer) => !controller.signal.aborted && setFiles(answer.files),
      () => !controller.signal.aborted && setFiles('failed'),
    )
    return () => controller.abort()
  }, [projectId, reads])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="text-title-sm font-semibold outline-none">
          Your uploads
        </h2>
        <Button variant="secondary" onClick={onBack}>
          Back to plan
        </Button>
      </div>
      <p className="text-body text-fg-muted">
        After the analysis, the files and the plan do not change. To use other files you have to
        analyse again, which discards the draft.
      </p>
      {files === 'failed' && (
        <Alert
          tone="error"
          action={{
            label: 'Try again',
            onClick: () => {
              setFiles(null)
              setReads((n) => n + 1)
            },
          }}
        >
          We could not load your files.
        </Alert>
      )}
      {files === null && (
        <p role="status" className="text-body text-fg-muted">
          Loading your files…
        </p>
      )}
      {Array.isArray(files) && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {files.map((f) => (
            <li key={f.id}>
              <Card className="flex items-center gap-4 p-4">
                <Thumb src={f.thumb_url ?? undefined} contain={f.kind === 'plan'} />
                <div className="min-w-0 flex-1">
                  <p title={f.filename} className="text-body font-medium [overflow-wrap:anywhere]">
                    {f.filename}
                  </p>
                  <p className="text-label text-fg-muted">
                    {f.kind === 'plan' ? 'Floor plan' : 'Photo'} · {formatBytes(f.size)}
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
