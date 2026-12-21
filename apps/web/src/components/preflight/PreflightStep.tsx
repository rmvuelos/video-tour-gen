import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { PreflightProvider, usePreflight } from '../../lib/preflight/context'
import { issueKeys, issuePlace } from '../../lib/preflight/issues'
import { suggestionNotice } from '../../lib/preflight/photo-hints'
import { usePreflightSource, type Source } from '../../lib/preflight/use-preflight-source'
import { useAutosave } from '../../lib/preflight/autosave'
import type { Project } from '../../lib/projects'
import { useMinWidth } from '../../lib/use-min-width'
import { Alert } from '../ui/Alert'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Eyebrow } from '../ui/Eyebrow'
import { ProgressBar } from '../ui/ProgressBar'
import { SaveStatus } from '../ui/SaveStatus'
import { AnalyzeStuck } from './AnalyzeStuck'
import { PreflightEditor } from './PreflightEditor'
import { ConflictAlerts } from './ConflictAlerts'
import { PreflightBar } from './PreflightBar'
import { TourView } from './TourView'
import { useApproval } from './use-approval'
import { usePreflightFocus } from './use-preflight-focus'

type Props = {
  project: Project
  /** Back to the uploads (read-only: nothing changes after the analysis, D-31). */
  onBack: () => void
  /** The server knows something the page does not: read the project again. */
  onStale?: () => void
  /** The 3D tour opened or closed in place of the editor: the page header follows it. */
  onTour?: (open: boolean) => void
  /** The analysis took too long or failed: offer to go on without its suggestions. */
  stuck?: boolean
}

const PILL = 'rounded-pill bg-control px-3 py-1 text-label font-medium text-fg'

function IdleCard({
  analyzing,
  phone,
  onStart,
}: {
  analyzing: boolean
  phone: boolean
  onStart: () => void
}) {
  return (
    <Card className="pointer-events-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
      {analyzing ? (
        <>
          <p id="reading" className="text-body">
            We are reading your plan
          </p>
          <ProgressBar labelledBy="reading" />
        </>
      ) : phone ? (
        <p className="text-body">Review your plan here. Tracing needs a larger screen.</p>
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
  say,
  onReload,
  onRefresh,
  onThumbError,
  onBack,
  onStale,
  onTour,
}: {
  project: Project
  source: Source
  plan: { widthPx: number; heightPx: number }
  say: (text: string) => void
  onReload: () => void
  onRefresh: () => void
  onThumbError: () => void
  onBack: () => void
  onStale: () => void
  onTour: (open: boolean) => void
}) {
  const { state, dispatch } = usePreflight()
  const save = useAutosave(project.id, state, source.revision, source.scene)
  const wrap = useRef<HTMLElement>(null)
  const [toTourButton, setToTourButton] = useState(0)
  useEffect(() => {
    if (toTourButton > 0) wrap.current?.querySelector<HTMLElement>('[data-open-tour]')?.focus()
  }, [toTourButton])
  const approval = useApproval({
    projectId: project.id,
    scene: state.scene,
    initial: { version: source.version, approved: project.status === 'approved' },
    saveNow: save.saveNow,
    say,
    onStale,
    onApproved: () => setToTourButton((n) => n + 1),
  })
  // a new edit of the rooms that gave photos a suggested room says so (an undo does not announce)
  const seen = useRef({ scene: state.scene, edits: state.past.length })
  useEffect(() => {
    const before = seen.current
    seen.current = { scene: state.scene, edits: state.past.length }
    if (state.past.length <= before.edits) return
    const notice = suggestionNotice(before.scene, state.scene)
    if (notice) say(notice)
  }, [state.scene, state.past.length, say])
  const analyzing = project.status === 'analyzing'
  const conflict = save.status === 'conflict' ? save.code : approval.remote
  const [started, setStarted] = useState(!source.fresh)
  // nothing is traced on a phone (the editor drops those tools): there is nothing to start
  const phone = !useMinWidth('--breakpoint-sheet')
  const [failedPlan, setFailedPlan] = useState<string | null>(null)
  const [tour, setTour] = useState(false)
  const heading = useId()
  const { focusPlan, focusSelected } = usePreflightFocus(wrap)

  // an analysis owns the draft, a conflict means saving would overwrite, an approval is being
  // made, and an approved plan waits for Edit plan: look, do not touch
  const locked =
    analyzing || conflict !== null || approval.approving || approval.mode === 'approved'
  useEffect(() => dispatch({ type: 'setLocked', locked }), [dispatch, locked])

  const problems = useMemo(() => issueKeys(state.scene, save.issues), [state.scene, save.issues])
  const planFailed = source.planUrl !== null && failedPlan === source.planUrl
  const { version } = approval
  const touring = tour && version !== null
  useEffect(() => {
    onTour(touring)
    return () => onTour(false)
  }, [touring, onTour])
  let pill = 'Draft'
  if (version !== null) {
    pill = approval.unchanged ? `Approved · v${version.number}` : `Edited since v${version.number}`
  }
  const back = async () => {
    if ((await save.saveNow()) === null)
      say('Your changes could not be saved, so you are still here.')
    else onBack()
  }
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
          <span className={PILL}>{pill}</span>
          <SaveStatus status={save.status} />
        </div>
      </div>
      <ConflictAlerts
        scene={state.scene}
        conflict={conflict}
        issues={save.status === 'invalid' ? save.issues : null}
        onReload={onReload}
        onShow={show}
      />
      {approval.failed && <Alert tone="error">We could not approve your plan. Try again.</Alert>}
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
      {touring ? (
        <TourView
          projectId={project.id}
          version={version.number}
          onBack={() => {
            setTour(false)
            setToTourButton((n) => n + 1)
          }}
        />
      ) : (
        <>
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
            idleBlocks={analyzing || !phone}
            idle={
              analyzing || !started ? (
                <IdleCard
                  analyzing={analyzing}
                  phone={phone}
                  onStart={() => {
                    setStarted(true)
                    focusPlan()
                  }}
                />
              ) : undefined
            }
          />
          {!analyzing && (started || phone) && (
            <PreflightBar
              mode={approval.mode}
              help={approval.help}
              unchanged={approval.unchanged}
              approving={approval.approving}
              version={version?.number ?? null}
              onBack={() => void back()}
              onApprove={() => void approval.approve()}
              onBlocked={say}
              onEdit={() => {
                approval.edit()
                say('Editing. Your changes need approving again.')
                focusPlan()
              }}
              onOpenTour={() => setTour(true)}
            />
          )}
        </>
      )}
    </section>
  )
}

/** Step 02 (frame 02): the editor over the draft of the project and the signed derivatives. */
export function PreflightStep({
  project,
  onBack,
  onStale = () => {},
  onTour = () => {},
  stuck = false,
}: Props) {
  const { source, reading, reload, refresh, onThumbError } = usePreflightSource(project.id)
  // one polite region for the whole step, which outlives the reload of the draft below
  const [said, setSaid] = useState({ text: '', nonce: 0 })
  const say = useCallback((text: string) => setSaid((p) => ({ text, nonce: p.nonce + 1 })), [])
  const status = useRef<Project['status'] | null>(null) // null: first render
  const top = useRef<HTMLDivElement>(null)
  const stuckNow = stuck && project.status === 'analyzing'
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- announcing a change of the page
    if (stuckNow) say('Suggestions are taking too long.')
  }, [stuckNow, say])
  useEffect(() => {
    const before = status.current
    status.current = project.status
    if (project.status === 'analyzing' && before !== 'analyzing') say('Reading your plan')
    if (before !== null && before !== project.status) {
      // an analysis wrote a new draft, or the server approved the plan: read it again
      reload()
      // the stuck alert had the focus and went away with the analysis: keep it on the step
      if (before === 'analyzing' && document.activeElement === document.body) top.current?.focus()
      if (before === 'analyzing') say('Your plan is ready')
      // eslint-disable-next-line react-hooks/set-state-in-effect -- announcing a change of the page
      else if (project.status === 'approved') say('This plan is approved.')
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
      <PreflightProvider initialScene={source.scene} hints={source.photoHints}>
        <Workspace
          project={project}
          source={source}
          plan={source.scene.plan}
          say={say}
          onReload={reload}
          onRefresh={refresh}
          onThumbError={onThumbError}
          onBack={onBack}
          onStale={onStale}
          onTour={onTour}
        />
      </PreflightProvider>
    )
  }
  return (
    <>
      <div role="status" className="sr-only">
        {said.text && <span key={said.nonce}>{said.text}</span>}
      </div>
      <div ref={top} tabIndex={-1} className="flex flex-col gap-section outline-none">
        {stuckNow && <AnalyzeStuck projectId={project.id} say={say} onDone={onStale} />}
        {body}
      </div>
    </>
  )
}
