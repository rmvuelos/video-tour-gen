import { useState } from 'react'
import { ApiRequestError } from '../../lib/api'
import { skipAnalyze } from '../../lib/uploads'
import { Alert } from '../ui/Alert'

/** The analysis is stuck: the editor stays blocked until the person gives the suggestions up. */
export function AnalyzeStuck({
  projectId,
  say,
  onDone,
}: {
  projectId: string
  say: (text: string) => void
  /** The server answered (skipped, or it was not stuck after all): read the project again. */
  onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const skip = async () => {
    if (busy) return
    setBusy(true)
    try {
      await skipAnalyze(projectId)
      onDone() // the project reloads: the button stays busy until the alert goes away
    } catch (error) {
      setBusy(false)
      if (error instanceof ApiRequestError && error.status === 409) {
        say('Still reading your plan.') // not stuck after all: the project is read again
        onDone()
      } else say('We could not skip the suggestions. Try again.')
    }
  }
  return (
    <Alert
      tone="info"
      // announced through the step's own region: a live alert born with its text may be missed
      quiet
      action={{ label: 'Continue without suggestions', busy, onClick: () => void skip() }}
    >
      Suggestions are taking too long.
    </Alert>
  )
}
