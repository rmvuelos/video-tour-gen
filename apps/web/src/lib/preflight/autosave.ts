// Debounced autosave of the whole draft. One save at a time; a change during a save is queued and
// only the latest goes out. A 409 stops saving for good (nothing is overwritten), a 422 waits for
// the next edit, and network errors retry with a bounded backoff.
import { useEffect, useState } from 'react'
import { SceneConflictError, SceneInvalidError, saveSceneDraft, type SceneIssue } from '../scene'
import type { Scene } from '../scene/schema'
import type { EditorState } from './editor'

export const AUTOSAVE_DEBOUNCE_MS = 800
const RETRY_DELAYS_MS = [1000, 2000, 4000]

export type AutosaveStatus = 'saved' | 'saving' | 'error' | 'conflict' | 'invalid'
export type AutosaveState = {
  status: AutosaveStatus
  issues: SceneIssue[]
  /** The 409 code (revision_conflict, project_not_editable...) when `status` is `conflict`. */
  code: SceneConflictError['code'] | null
}

const SAVED: AutosaveState = { status: 'saved', issues: [], code: null }

function createAutosaver(
  projectId: string,
  initial: { revision: number; scene: Scene },
  onChange: (state: AutosaveState) => void,
) {
  let revision = initial.revision
  let saved = initial.scene
  let latest = initial.scene
  let busy = false
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let control = new AbortController()
  const report = (state: AutosaveState) => {
    if (!control.signal.aborted) onChange(state)
  }
  const sleep = (ms: number) => new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))

  async function flush() {
    if (busy || stopped || control.signal.aborted) return
    busy = true
    let failures = 0
    try {
      while (latest !== saved && !control.signal.aborted) {
        report({ ...SAVED, status: 'saving' })
        const sent = latest
        try {
          const answer = await saveSceneDraft(projectId, revision, sent, control.signal)
          if (control.signal.aborted) return
          ;[revision, saved, failures] = [answer.revision, sent, 0]
        } catch (error) {
          if (control.signal.aborted) return
          if (error instanceof SceneConflictError) {
            stopped = true
            return report({ status: 'conflict', issues: [], code: error.code })
          }
          if (error instanceof SceneInvalidError) {
            return report({ status: 'invalid', issues: error.issues, code: null })
          }
          report({ ...SAVED, status: 'error' })
          const delay = RETRY_DELAYS_MS[failures++]
          if (delay === undefined) return
          await sleep(delay)
        }
      }
      report(SAVED)
    } finally {
      busy = false
    }
  }

  return {
    start() {
      control = new AbortController()
    },
    push(scene: Scene) {
      if (scene === latest || stopped) return
      latest = scene
      report({ ...SAVED, status: 'saving' })
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), AUTOSAVE_DEBOUNCE_MS)
    },
    stop() {
      clearTimeout(timer)
      control.abort()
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
): AutosaveState {
  const [result, setResult] = useState(SAVED)
  const [saver] = useState(() =>
    createAutosaver(projectId, { revision, scene: state.scene }, setResult),
  )
  useEffect(() => {
    saver.start()
    return () => saver.stop()
  }, [saver])
  const { scene } = state
  useEffect(() => saver.push(scene), [saver, scene])
  return result
}
