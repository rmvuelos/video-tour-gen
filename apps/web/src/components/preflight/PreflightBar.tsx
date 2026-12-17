import { useId } from 'react'
import { Button } from '../ui/Button'

// From a tablet to the width of the side-by-side editor the plan is long: the bar stays in view
// (gate §6). Wider, everything fits and the bar is in the flow.
const STICKY =
  'sheet:max-editor:sticky sheet:max-editor:bottom-0 sheet:max-editor:z-30 sheet:max-editor:border-t sheet:max-editor:border-line sheet:max-editor:bg-canvas sheet:max-editor:py-3'

type Props = {
  /** `approved`: the plan is read-only and the way on is the 3D tour. */
  mode: 'editing' | 'approved'
  /** What is missing to approve, in short phrases; empty when nothing is. */
  help: readonly string[]
  /** Editing, and the plan is the same as the approved version: nothing to approve again. */
  unchanged?: boolean
  approving: boolean
  /** The approved version, if there is one. */
  version: number | null
  onBack: () => void
  onApprove: () => void
  /** Approve was pressed while it cannot: what is missing, to say out loud. */
  onBlocked: (text: string) => void
  onEdit: () => void
  onOpenTour: () => void
}

/** The bottom bar of step 02 (gate §3.4). */
export function PreflightBar({
  mode,
  help,
  unchanged = false,
  approving,
  version,
  onBack,
  onApprove,
  onBlocked,
  onEdit,
  onOpenTour,
}: Props) {
  const helpId = useId()
  if (mode === 'approved') {
    return (
      <div className={`flex flex-wrap items-center justify-end gap-4 ${STICKY}`}>
        <Button variant="secondary" onClick={onEdit}>
          Edit plan
        </Button>
        <Button variant="cta" data-open-tour onClick={onOpenTour}>
          Open 3D tour
        </Button>
      </div>
    )
  }
  const blocked = unchanged || help.length > 0
  let text = 'Ready to approve.'
  if (unchanged) text = `No changes since v${version}.`
  else if (help.length > 0) text = `Before you can approve: ${help.join(', ')}.`
  return (
    <div className={`flex flex-wrap items-center justify-between gap-4 ${STICKY}`}>
      <Button variant="secondary" onClick={onBack}>
        Back to uploads
      </Button>
      <p id={helpId} className="min-w-0 flex-1 text-center text-label text-fg-muted">
        {text}
      </p>
      <Button
        variant="cta"
        aria-disabled={blocked || approving || undefined}
        aria-describedby={helpId}
        onClick={() => {
          if (approving) return
          if (blocked)
            onBlocked(text) // the text is not a live region: it is said when asked
          else onApprove()
        }}
      >
        {approving ? 'Approving…' : 'Approve & generate'}
      </Button>
    </div>
  )
}
