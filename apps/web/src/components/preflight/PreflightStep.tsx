import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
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
import { ConflictAlerts } from './ConflictAlerts'
import { usePreflightFocus } from './use-preflight-focus'

type Props = { project: Project }

const PILL = 'rounded-pill bg-control px-3 py-1 text-label font-medium text-fg'

function IdleCard({ analyzing, onStart }: { analyzing: boolean; onStart: () => void }) {
  return (
    <Card className="flex max-w-md flex-col items-center gap-4 p-6 text-center">
      {analyzing ? (
        <>
          <p id="reading" className="text-body">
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
  plan,
  onReload,
  onRefresh,
  onThumbError,
}: {
  project: Project
  source: Source
  plan: { widthPx: number; heightPx: number }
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
  const wrap = useRef<HTMLElement>(null)
  const heading = useId()
  const { focusPlan, focusSelected } = usePreflightFocus(wrap)

  // an analysis owns the draft, a conflict means saving would overwrite: look, do not touch
  const locked = analyzing || conflict
  useEffect(() => dispatch({ type: 'setLocked', locked }), [dispatch, locked])

  const problems = useMemo(() => issueKeys(state.scene, save.issues), [state.scene, save.issues])
  const planFailed = source.planUrl !== null && failedPlan === source.planUrl
  const show = (path: string | null) => {
    const place = issuePlace(state.scene, path)
    if (!place) return
    dispatch({ type: 'select', selection: place.selection })
    focusSelected()
  }

  return (
    <section ref={wrap} aria-labelledby={heading} className="flex flex-col gap-section">
      <h2 id={heading} className="sr-only">
        Floor plan editor
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Eyebrow>Floor plan</Eyebrow>
        <div className="flex flex-wrap items-center gap-4">
          <span className={PILL}>{project.status === 'approved' ? 'Approved' : 'Draft'}</span>
          <SaveStatus status={save.status} />
        </div>
      </div>
      <ConflictAlerts
        scene={state.scene}
        conflict={conflict ? (save.code ?? 'project_not_editable') : null}
        issues={save.status === 'invalid' ? save.issues : null}
        onReload={onReload}
        onShow={show}
      />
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
        widthPx={plan.widthPx}
        heightPx={plan.heightPx}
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
                setStarted(true)
                focusPlan()
              }}
            />
          ) : undefined
        }
      />
    </section>
  )
}

/** Step 02 (frame 02): the editor over the draft of the project and the signed derivatives. */
export function PreflightStep({ project }: Props) {
  const { source, reading, reload, refresh, onThumbError } = usePreflightSource(
    project.id,
    project.status === 'approved',
  )
  // one polite region for the whole step, which outlives the reload of the draft below
  const [said, setSaid] = useState({ text: '', nonce: 0 })
  const say = useCallback((text: string) => setSaid((p) => ({ text, nonce: p.nonce + 1 })), [])
  const status = useRef<Project['status'] | null>(null) // null: first render
  useEffect(() => {
    const before = status.current
    status.current = project.status
    if (project.status === 'analyzing' && before !== 'analyzing') say('Reading your plan')
    if (before === 'analyzing' && project.status !== 'analyzing') {
      reload() // the analysis wrote a new draft
      say('Your plan is ready')
    }
  }, [project.status, reload, say])
  let body
  if (source === 'failed') {
    body = (
      <Alert
        tone="error"
        action={{ label: 'Try again', busy: reading, onClick: () => !reading && reload() }}
      >
        We could not load your floor plan.
      </Alert>
    )
  } else if (source === null) {
    body = (
      <p role="status" className="text-body text-fg-muted">
        Loading your floor plan…
      </p>
    )
  } else if (!source.scene.plan) {
    body = (
      <Alert tone="error">
        This draft has no floor plan to show. Upload your plan again to start a new one.
      </Alert>
    )
  } else {
    body = (
      <PreflightProvider initialScene={source.scene}>
        <Workspace
          project={project}
          source={source}
          plan={source.scene.plan}
          onReload={reload}
          onRefresh={refresh}
          onThumbError={onThumbError}
        />
      </PreflightProvider>
    )
  }
  return (
    <>
      <div role="status" className="sr-only">
        {said.text && <span key={said.nonce}>{said.text}</span>}
      </div>
      {body}
    </>
  )
}
