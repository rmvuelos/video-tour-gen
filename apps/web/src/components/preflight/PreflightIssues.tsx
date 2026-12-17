import { issueName, issueText } from '../../lib/preflight/issues'
import type { SceneIssue } from '../../lib/scene'
import type { Scene } from '../../lib/scene/schema'
import { Alert } from '../ui/Alert'

/** What the server rejected on save, each with a way to find it: the plan rings it too. */
export function PreflightIssues({
  scene,
  issues,
  onShow,
}: {
  scene: Scene
  issues: readonly SceneIssue[]
  onShow: (path: string | null) => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <Alert tone="error">Some changes were not saved. Fix these and they will be.</Alert>
      <ul aria-label="Problems to fix" className="flex flex-col gap-2 text-body text-fg">
        {issues.map((issue, i) => {
          const name = issueName(scene, issue.path)
          return (
            <li
              key={`${issue.path}-${issue.code}-${i}`}
              className="flex flex-wrap items-center gap-2"
            >
              <span>{`${name}: ${issueText(issue.code)}`}</span>
              <button
                type="button"
                aria-label={`Show ${name}`}
                onClick={() => onShow(issue.path)}
                className="min-h-10 cursor-pointer rounded-control px-2 text-label font-medium underline"
              >
                Show
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
