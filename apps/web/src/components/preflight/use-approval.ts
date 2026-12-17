// Approving from the bottom bar: save what is pending, approve that revision, and keep what the
// server answers: the version, what blocks it, or why it cannot be done at all.
import { useEffect, useRef, useState } from 'react'
import { approvalBlockers } from '../../lib/preflight/approval'
import { approvalHelp } from '../../lib/preflight/issues'
import {
  SceneConflictError,
  SceneNotApprovableError,
  approveScene,
  type SceneIssue,
} from '../../lib/scene'
import type { Scene } from '../../lib/scene/schema'

type Version = { number: number; scene: Scene } | null

export function useApproval(input: {
  projectId: string
  /** The scene on screen. */
  scene: Scene
  /** What the project opened with: its latest version, and whether that is what it stands at. */
  initial: { version: Version; approved: boolean }
  saveNow: () => Promise<number | null>
  say: (text: string) => void
  /** The server says it was approved already: the page has to read the project again. */
  onStale: () => void
  /** The plan is approved and is the one on screen: the focus can go to what comes next. */
  onApproved?: (() => void) | undefined
}) {
  const { projectId, scene, initial, saveNow, say, onStale, onApproved } = input
  const [version, setVersion] = useState(initial.version)
  const [mode, setMode] = useState<'editing' | 'approved'>(
    initial.approved && initial.version !== null ? 'approved' : 'editing',
  )
  const [approving, setApproving] = useState(false)
  const [blocked, setBlocked] = useState<{ scene: Scene; issues: SceneIssue[] } | null>(null)
  const [remote, setRemote] = useState<SceneConflictError['code'] | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(scene)
  const alive = useRef(true)
  const busy = useRef(false) // a second press before the first one has rendered
  useEffect(() => {
    latest.current = scene
  })
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // what the server said holds until the scene changes
  const issues = blocked?.scene === scene ? blocked.issues : approvalBlockers(scene)

  function refused(error: unknown) {
    if (error instanceof SceneNotApprovableError) {
      setBlocked({ scene: latest.current, issues: error.issues })
      say(`The plan was not approved: ${approvalHelp(error.issues).join(', ')}.`)
    } else if (error instanceof SceneConflictError) {
      if (error.code === 'already_approved') onStale()
      else setRemote(error.code)
    } else {
      setFailed(true)
    }
  }

  async function approve() {
    if (busy.current) return
    busy.current = true
    setApproving(true)
    setFailed(false)
    setRemote(null)
    try {
      const revision = await saveNow()
      // what was saved is what gets approved, whatever the screen shows by the time it answers
      const saved = latest.current
      if (!alive.current) return
      if (revision === null) return say('The plan was not approved because it could not be saved.')
      const answer = await approveScene(projectId, revision)
      if (!alive.current) return
      setVersion({ number: answer.version, scene: saved })
      say(`Approved as version ${answer.version}.`)
      if (latest.current === saved) {
        setMode('approved')
        onApproved?.()
      }
    } catch (error) {
      if (alive.current) refused(error)
    } finally {
      busy.current = false
      if (alive.current) setApproving(false)
    }
  }

  return {
    mode,
    version,
    approving,
    failed,
    /** A 409 on approving: the plan moved or the project cannot take it. */
    remote,
    help: approvalHelp(issues),
    /** Editing the very plan that was approved: nothing to approve again. */
    unchanged: version !== null && version.scene === scene,
    approve,
    edit: () => setMode('editing'),
  }
}
