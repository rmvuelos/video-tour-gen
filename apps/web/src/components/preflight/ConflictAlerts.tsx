import { useEffect, useRef } from 'react'
import type { SceneIssue } from '../../lib/scene'
import type { Scene } from '../../lib/scene/schema'
import { Alert } from '../ui/Alert'
import { PreflightIssues } from './PreflightIssues'

type Props = {
  scene: Scene
  /** The code of a 409 on saving, if there was one. */
  conflict: string | null
  /** What the server rejected of the draft (a 422). */
  issues: readonly SceneIssue[] | null
  onReload: () => void
  onShow: (path: string | null) => void
}

const TEXT: Record<string, string> = {
  revision_conflict: 'This plan changed in another tab. Reload discards the changes you made here.',
}
const NOT_EDITABLE = "This project can't be edited now, so you can only look at the plan."

/** What the save could not do: a conflict (with its way out) or a draft the server rejected. */
export function ConflictAlerts({ scene, conflict, issues, onReload, onShow }: Props) {
  const box = useRef<HTMLDivElement>(null)
  // the editor is locked: the focus goes to the one thing that can be done
  const open = conflict !== null
  useEffect(() => {
    if (open) box.current?.querySelector('button')?.focus()
  }, [open])
  return (
    <>
      {conflict !== null && (
        <div ref={box}>
          <Alert tone="error" action={{ label: 'Reload', onClick: onReload }}>
            {TEXT[conflict] ?? NOT_EDITABLE}
          </Alert>
        </div>
      )}
      {issues !== null && <PreflightIssues scene={scene} issues={issues} onShow={onShow} />}
    </>
  )
}
