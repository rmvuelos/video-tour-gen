import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { getSceneVersion } from '../../lib/scene'
import type { Scene } from '../../lib/scene/schema'
import { Alert } from '../ui/Alert'
import { Button } from '../ui/Button'
import { TourExport } from './TourExport'

// three and R3F load with the 3D view only, never with the editor itself.
const SceneView = lazy(() => import('../scene/SceneView').then((m) => ({ default: m.SceneView })))

/**
 * The approved version of the plan in 3D. shortcut: step 03 has no route yet, so the tour opens in
 * this page, in place of the editor; when step 03 exists, "Open 3D tour" goes there instead.
 */
export function TourView({
  projectId,
  version,
  onBack,
}: {
  projectId: string
  version: number
  onBack: () => void
}) {
  const [scene, setScene] = useState<Scene | 'failed' | null>(null)
  const [reads, setReads] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  useEffect(() => {
    const controller = new AbortController()
    getSceneVersion(projectId, version, controller.signal).then(
      (answer) => !controller.signal.aborted && setScene(answer.scene),
      () => !controller.signal.aborted && setScene('failed'),
    )
    return () => controller.abort()
  }, [projectId, version, reads])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="text-title-sm font-semibold outline-none">
          Your 3D tour
        </h2>
        <Button variant="secondary" onClick={onBack}>
          Back to plan
        </Button>
        {scene !== null && scene !== 'failed' && <TourExport scene={scene} version={version} />}
      </div>
      {scene === 'failed' && (
        <Alert
          tone="error"
          action={{
            label: 'Try again',
            onClick: () => {
              setScene(null)
              setReads((n) => n + 1)
            },
          }}
        >
          We could not load your 3D tour.
        </Alert>
      )}
      {scene === null && (
        <p role="status" className="text-body text-fg-muted">
          Loading your 3D tour…
        </p>
      )}
      {scene !== null && scene !== 'failed' && (
        <div className="relative min-h-canvas rounded-card-lg bg-surface">
          <Suspense fallback={<p className="p-6">Loading 3D view…</p>}>
            <SceneView scene={scene} />
          </Suspense>
        </div>
      )}
    </div>
  )
}
