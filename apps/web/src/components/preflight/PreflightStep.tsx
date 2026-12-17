import { useEffect, useMemo, useRef, useState } from 'react'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { issueKeys, issuePlace } from '../../lib/preflight/issues'
import { usePreflightSource, type Source } from '../../lib/preflight/use-preflight-source'
import { useAutosave } from '../../lib/preflight/autosave'
import type { Project } from '../../lib/projects'
import { Alert } from '../ui/Alert'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Eyebrow } from '../ui/Eyebrow'
import { ProgressBar } from '../ui/ProgressBar'
import { SaveStatus } from '../ui/SaveStatus'
import { PreflightEditor } from './PreflightEditor'
import { PreflightIssues } from './PreflightIssues'

type Props = { project: Project }

const PILL = 'rounded-pill bg-control px-3 py-1 text-label font-medium text-fg'

function IdleCard({ analyzing, onStart }: { analyzing: boolean; onStart: () => void }) {
  return (
    <Card className="flex max-w-md flex-col items-center gap-4 p-6 text-center">
      {analyzing ? (
        <>
          <p id="reading" role="status" className="text-body">
            We are reading your plan
          </p>
          <ProgressBar labelledBy="reading" />
        </>
      ) : (
        <>
          <p className="text-body">Start by setting the scale and tracing the outer walls</p>
          <Button onClick={onStart}>Start tracing</Button>
        </>
      )}
    </Card>
  )
}

function Workspace({
  project,
  source,
  onReload,
  onRefresh,
  onThumbError,
}: {
  project: Project
  source: Source
  onReload: () => void
  onRefresh: () => void
  onThumbError: () => void
}) {
  const { state, dispatch } = usePreflight()
  const save = useAutosave(project.id, state, source.revision)
  const analyzing = project.status === 'analyzing'
  const conflict = save.status === 'conflict'
  const [started, setStarted] = useState(!source.fresh)
  const [failedPlan, setFailedPlan] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const focusCanvas = useRef(false)
  const [shown, setShown] = useState(0)

  // an analysis owns the draft, a conflict means saving would overwrite: look, do not touch
  const locked = analyzing || conflict
  useEffect(() => dispatch({ type: 'setLocked', locked }), [dispatch, locked])
  useEffect(() => {
    if (started && focusCanvas.current) {
      focusCanvas.current = false
      wrap.current?.querySelector<HTMLElement>('[role="application"]')?.focus()
    }
  }, [started])
  useEffect(() => {
    if (shown > 0) {
      wrap.current
        ?.querySelector<SVGElement>('[data-plan-item][aria-pressed="true"]')
        ?.focus({ preventScroll: true })
    }
  }, [shown])

  const problems = useMemo(() => issueKeys(state.scene, save.issues), [state.scene, save.issues])
  const planFailed = source.planUrl !== null && failedPlan === source.planUrl
  const show = (path: string | null) => {
    const place = issuePlace(state.scene, path)
    if (!place) return
    dispatch({ type: 'select', selection: place.selection })
    setShown((n) => n + 1)
  }

  return (
    <div ref={wrap} className="flex flex-col gap-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Eyebrow>Floor plan</Eyebrow>
        <div className="flex flex-wrap items-center gap-4">
          <span className={PILL}>{project.status === 'approved' ? 'Approved' : 'Draft'}</span>
          <SaveStatus status={save.status} />
        </div>
      </div>
      {conflict && (
        <Alert tone="error" action={{ label: 'Reload', onClick: onReload }}>
          {save.code === 'revision_conflict'
            ? 'This plan changed in another tab.'
            : "This project can't be edited now, so you can only look at the plan."}
        </Alert>
      )}
      {save.status === 'invalid' && (
        <PreflightIssues scene={state.scene} issues={save.issues} onShow={show} />
      )}
      {planFailed && (
        <Alert
          tone="error"
          action={{
            label: 'Try again',
            onClick: () => {
              setFailedPlan(null)
              onRefresh()
            },
          }}
        >
          We could not load your plan.
        </Alert>
      )}
      <PreflightEditor
        planUrl={source.planUrl}
        widthPx={source.scene.plan!.widthPx}
        heightPx={source.scene.plan!.heightPx}
        declaredAreaM2={project.area_m2 ?? undefined}
        photoThumbs={source.photoThumbs}
        problems={problems}
        onPlanError={() => {
          setFailedPlan(source.planUrl)
          onThumbError()
        }}
        idle={
          analyzing || !started ? (
            <IdleCard
              analyzing={analyzing}
              onStart={() => {
                focusCanvas.current = true
                setStarted(true)
              }}
            />
          ) : undefined
        }
      />
    </div>
  )
}

/** Step 02 (frame 02): the editor over the draft of the project and the signed derivatives. */
export function PreflightStep({ project }: Props) {
  const { source, reading, reload, refresh, onThumbError } = usePreflightSource(project.id)
  if (source === 'failed') {
    return (
      <Alert
        tone="error"
        action={{ label: 'Try again', busy: reading, onClick: () => !reading && reload() }}
      >
        We could not load your floor plan.
      </Alert>
    )
  }
  if (source === null) {
    return (
      <p role="status" className="text-body text-fg-muted">
        Loading your floor plan…
      </p>
    )
  }
  return (
    <PreflightProvider initialScene={source.scene}>
      <Workspace
        project={project}
        source={source}
        onReload={reload}
        onRefresh={refresh}
        onThumbError={onThumbError}
      />
    </PreflightProvider>
  )
}
