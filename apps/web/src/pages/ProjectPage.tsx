import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { Alert } from '../components/ui/Alert'
import { PageTitle } from '../components/PageTitle'
import { IngestStatus } from '../components/IngestStatus'
import { PreflightHeader } from '../components/preflight/PreflightHeader'
import { PreflightStep } from '../components/preflight/PreflightStep'
import { UploadHeader } from '../components/UploadHeader'
import { UploadsReadOnly } from '../components/UploadsReadOnly'
import { Uploader } from '../components/Uploader'
import { ApiRequestError } from '../lib/api'
import { getProject, type Project } from '../lib/projects'
import { useDocumentTitle } from '../lib/use-document-title'
import { useAnalyzePoll } from '../lib/use-analyze-poll'
import { useProjectCrumb } from '../lib/use-project-crumb'

// After a job finishes the project may take a moment to show its new status.
const REREAD_MS = 2000
const MAX_REREADS = 5

type State = { project: Project } | { error: string } | null

function ProjectBody({
  project,
  onSubmitted,
  onSettled,
  onNotEditable,
  onStale,
  onTour,
  stuck,
}: {
  project: Project
  onSubmitted: () => void
  onSettled: () => void
  onNotEditable: () => void
  onStale: () => void
  onTour: (open: boolean) => void
  stuck: boolean
}) {
  // Back to uploads from step 02: the same files, only to look at (D-31).
  const [uploads, setUploads] = useState(false)
  switch (project.status) {
    case 'ingesting':
      // A failed job stays here with its retry; only a finished one changes the project.
      return (
        <IngestStatus
          key={project.id}
          projectId={project.id}
          onSettled={(job) => job.status === 'done' && onSettled()}
        />
      )
    case 'ready':
    case 'analyzing':
    case 'preflight':
    case 'approved':
      // the header with the h1 of step 02 is above, in ProjectView
      return uploads ? (
        <UploadsReadOnly projectId={project.id} onBack={() => setUploads(false)} />
      ) : (
        <PreflightStep
          key={project.id}
          project={project}
          onBack={() => setUploads(true)}
          onStale={onStale}
          onTour={onTour}
          stuck={stuck}
        />
      )
    case 'draft':
    case 'needs_fix':
      return (
        <>
          <UploadHeader />
          <Uploader
            key={project.id}
            projectId={project.id}
            projectName={project.name}
            initial={{
              area_m2: project.area_m2,
              area_kind: project.area_kind,
              description: project.description,
            }}
            onSubmitted={onSubmitted}
            onNotEditable={onNotEditable}
          />
        </>
      )
    default:
      return project.status satisfies never
  }
}

function ProjectView({ id }: { id: string }) {
  const [state, setState] = useState<State>(null)
  // Bumped to read the project again (after a job settles).
  const [reads, setReads] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const [touring, setTouring] = useState(false) // step 02 shows the tour: the header is phase 03
  useDocumentTitle(state && 'project' in state ? state.project.name : 'Project')
  useProjectCrumb(state && 'project' in state ? state.project.name : undefined)

  // Set once a job is done: until the project shows its new status, errors and a stale
  // "ingesting" keep the current view and read again instead of replacing it.
  const expecting = useRef(false)
  const attempts = useRef(0)
  // The project on screen is being analyzed: the poll reads it again by itself, so a failed
  // read keeps the view and the next tick tries again. A read of the poll is in flight.
  const analyzing = useRef(false)
  const reading = useRef(false)
  const isAnalyzing = !!state && 'project' in state && state.project.status === 'analyzing'
  useEffect(() => {
    analyzing.current = isAnalyzing
  }, [isAnalyzing])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = (giveUp: string) => {
      attempts.current += 1
      if (attempts.current < MAX_REREADS)
        timer = setTimeout(() => setReads((n) => n + 1), REREAD_MS)
      else {
        expecting.current = false
        setState({ error: giveUp })
      }
    }
    reading.current = true
    getProject(id, controller.signal).then(
      (project) => {
        if (controller.signal.aborted) return
        reading.current = false
        setRetrying(false)
        if (expecting.current && project.status === 'ingesting') {
          return later('We could not confirm the result yet.')
        }
        expecting.current = false
        attempts.current = 0
        setState({ project })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        reading.current = false
        setRetrying(false)
        if (analyzing.current) return // the poll asks again
        const message = error instanceof ApiRequestError ? error.message : 'Something went wrong.'
        if (expecting.current) return later(message)
        setState({ error: message })
      },
    )
    return () => {
      controller.abort()
      reading.current = false
      clearTimeout(timer)
    }
  }, [id, reads])

  const reread = useCallback(() => setReads((n) => n + 1), [])
  const stuck = useAnalyzePoll(id, isAnalyzing, reread, () => reading.current)
  const tryAgain = () => {
    if (retrying) return
    expecting.current = false
    attempts.current = 0
    // The alert stays mounted (busy) so the focus stays on its button until the answer comes.
    setRetrying(true)
    reread()
  }

  if (state && 'error' in state) {
    return (
      <Alert tone="error" action={{ label: 'Try again', busy: retrying, onClick: tryAgain }}>
        {state.error}
      </Alert>
    )
  }
  if (!state)
    return (
      <p role="status" className="text-body text-fg-muted">
        Loading project…
      </p>
    )
  const { status } = state.project
  const editing = status === 'draft' || status === 'needs_fix'
  const checking =
    status === 'ready' || status === 'analyzing' || status === 'preflight' || status === 'approved'
  return (
    <div className="flex flex-col gap-section">
      {checking ? (
        <PreflightHeader phase={touring ? 'tour' : 'check'} />
      ) : (
        // In the upload view the name is shown in the overview card: the h1 is for assistive tech.
        <PageTitle className={`break-words ${editing ? 'sr-only' : 'text-title-lg font-semibold'}`}>
          {state.project.name}
        </PageTitle>
      )}
      <ProjectBody
        project={state.project}
        onSubmitted={() => setState({ project: { ...state.project, status: 'ingesting' } })}
        onSettled={() => {
          expecting.current = true
          attempts.current = 0
          reread()
        }}
        onNotEditable={reread}
        onStale={reread}
        onTour={setTouring}
        stuck={stuck}
      />
    </div>
  )
}

/** `key` gives every project its own state, so a new id never shows the previous project. */
export function ProjectPage() {
  const { id = '' } = useParams()
  return <ProjectView key={id} id={id} />
}
