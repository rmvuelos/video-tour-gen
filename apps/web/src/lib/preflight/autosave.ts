// Debounced autosave of the whole draft. One save at a time; a change during a save is queued and
// only the latest goes out. A 409 stops saving for good (nothing is overwritten) unless the server
// turns out to hold exactly what was sent (the PUT answer got lost); a 422 or a client error waits
// for the next edit; network and server errors retry with a bounded backoff that an edit cancels.
// Unmounting with unsaved changes sends them once, unaborted.
import { useEffect, useMemo, useState } from 'react'
import { ApiRequestError } from '../api'
import {
  SceneConflictError,
  SceneInvalidError,
  getSceneDraft,
  saveSceneDraft,
  type SceneIssue,
} from '../scene'
import type { Scene } from '../scene/schema'
import type { EditorState } from './editor'
import { deepEqual } from './same'

const AUTOSAVE_DEBOUNCE_MS = 800
const RETRY_DELAYS_MS = [1000, 2000, 4000]
const RETRYABLE_4XX = new Set([408, 429])

type AutosaveStatus = 'saved' | 'saving' | 'error' | 'conflict' | 'invalid'
export type AutosaveState = {
  status: AutosaveStatus
  issues: SceneIssue[]
  /** The 409 code (revision_conflict, project_not_editable...) when `status` is `conflict`. */
  code: SceneConflictError['code'] | null
}

const SAVED: AutosaveState = { status: 'saved', issues: [], code: null }

const retryable = (error: unknown) =>
  !(error instanceof ApiRequestError) || error.status >= 500 || RETRYABLE_4XX.has(error.status)

/** Exported for the tests; the component side is `useAutosave`. */
export function createAutosaver(
  projectId: string,
  initial: { revision: number; scene: Scene },
  onChange: (state: AutosaveState) => void,
) {
  let revision = initial.revision
  let saved = initial.scene
  let latest = initial.scene
  let sent = initial.scene
  let current: Promise<boolean> | null = null // the save loop running, if any
  let asked = false // someone is waiting for the answer: a failure is final, no waits
  let conflicted = false
  let quiet = false // unmounted with changes pending: finish the job, report nothing
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let wake: (() => void) | null = null
  let control = new AbortController()

  let last: AutosaveState | null = null
  const report = (state: AutosaveState) => {
    if (quiet || control.signal.aborted) return
    // the same news again would only re-render the editor
    const same =
      last &&
      last.status === state.status &&
      last.code === state.code &&
      last.issues === state.issues
    if (same) return
    last = state
    onChange(state)
  }
  const warn = (event: BeforeUnloadEvent) => event.preventDefault()
  const syncUnloadWarning = () =>
    latest !== saved
      ? window.addEventListener('beforeunload', warn)
      : window.removeEventListener('beforeunload', warn)

  /** Resolves true when the wait ran out, false when an edit, an abort or stop() cut it short. */
  const sleep = (ms: number) =>
    new Promise<boolean>((resolve) => {
      const done = (elapsed: boolean) => {
        clearTimeout(retryTimer)
        wake = null
        resolve(elapsed)
      }
      wake = () => done(false)
      retryTimer = setTimeout(() => done(true), ms)
      control.signal.addEventListener('abort', wake, { once: true })
    })

  const schedule = () => {
    clearTimeout(debounceTimer)
    wake?.()
    debounceTimer = setTimeout(() => void flush(), AUTOSAVE_DEBOUNCE_MS)
    report({ ...SAVED, status: 'saving' })
  }

  /** After a 409: is the server already holding what we sent? Then take its revision. */
  async function serverHoldsSent(): Promise<boolean> {
    try {
      const draft = await getSceneDraft(projectId, control.signal)
      if (draft === null || !deepEqual(draft.scene, sent)) return false
      ;[revision, saved] = [draft.revision, sent]
      syncUnloadWarning()
      return true
    } catch {
      return false // cannot tell: it stays a real conflict
    }
  }

  /** One loop at a time; asking again joins it. Resolves true when everything is saved. */
  function flush(): Promise<boolean> {
    if (current) return current
    if (conflicted || control.signal.aborted) return Promise.resolve(false)
    current = run().finally(() => (current = null))
    return current
  }

  async function run(): Promise<boolean> {
    let failures = 0
    try {
      while (latest !== saved && !control.signal.aborted) {
        report({ ...SAVED, status: 'saving' })
        sent = latest
        try {
          const answer = await saveSceneDraft(projectId, revision, sent, control.signal)
          if (control.signal.aborted) return false
          ;[revision, saved, failures] = [answer.revision, sent, 0]
          syncUnloadWarning()
        } catch (error) {
          if (control.signal.aborted) return false
          if (error instanceof SceneConflictError) {
            if (error.code === 'revision_conflict' && (await serverHoldsSent())) continue
            if (control.signal.aborted) return false // unmounted while asking: not a real conflict
            conflicted = true
            report({ status: 'conflict', issues: [], code: error.code })
            return false
          }
          if (error instanceof SceneInvalidError) {
            report({ status: 'invalid', issues: error.issues, code: null })
            return false
          }
          report({ ...SAVED, status: 'error' })
          const delay = RETRY_DELAYS_MS[failures++]
          if (quiet || asked || delay === undefined || !retryable(error)) return false
          if (!(await sleep(delay)) && !quiet) return false
        }
      }
      report(SAVED)
      return !control.signal.aborted
    } finally {
      // an edit arrived while saving or waiting and nothing else will pick it up
      // (edits undone back to what is saved need nothing)
      const unsent = latest !== sent && latest !== saved
      if (!conflicted && !quiet && !control.signal.aborted && unsent) schedule()
    }
  }

  return {
    start() {
      control = new AbortController()
      quiet = false
      // remounted with changes the last stop could not save
      if (latest !== saved && !conflicted) {
        syncUnloadWarning()
        schedule()
      }
    },
    push(scene: Scene) {
      if (scene === latest || conflicted) return
      latest = scene
      syncUnloadWarning()
      schedule()
    },
    /** Sends what is pending now (no waiting for the debounce); the revision, or null if it did not go. */
    async saveNow(): Promise<number | null> {
      clearTimeout(debounceTimer)
      asked = true
      try {
        wake?.() // a retry wait is cut short: the loop ends, and the next one tries once
        if (!(await flush()) && latest !== saved) await flush()
      } finally {
        asked = false
      }
      return latest === saved ? revision : null
    },
    stop() {
      clearTimeout(debounceTimer)
      window.removeEventListener('beforeunload', warn)
      if (latest !== saved && !conflicted) {
        quiet = true // the last edits must not die with the component
        wake?.()
        void flush()
      } else {
        wake?.()
        control.abort()
      }
    },
  }
}

/**
 * `revision` is the draft's revision when the editor opened (0 without a draft); later ones come
 * from the server's answers. `projectId` must stay the same for the life of the component.
 */
export function useAutosave(
  projectId: string,
  state: EditorState,
  revision: number,
  /** The scene the draft holds on the server; what the editor opened with when it differs (a suggestion). */
  stored: Scene = state.scene,
): AutosaveState & { saveNow: () => Promise<number | null> } {
  const [result, setResult] = useState(SAVED)
  const [saver] = useState(() => createAutosaver(projectId, { revision, scene: stored }, setResult))
  useEffect(() => {
    saver.start()
    return () => saver.stop()
  }, [saver])
  const { scene } = state
  // a drag is one edit: nothing is saved, and nobody re-renders, until it is over
  const dragging = state.gesture !== null
  useEffect(() => {
    if (!dragging) saver.push(scene)
  }, [saver, scene, dragging])
  // the same object until something changes: nobody re-renders for a drag
  return useMemo(() => ({ ...result, saveNow: saver.saveNow }), [result, saver])
}
