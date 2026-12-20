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
  // the alert goes away with the answer: the focus moves to the title of the step, not to the body
  const done = () => {
    document.querySelector<HTMLElement>('h1')?.focus()
    onDone()
  }
  const skip = async () => {
    if (busy) return
    setBusy(true)
    try {
      await skipAnalyze(projectId)
      say('Continuing without suggestions.')
      done()
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409) done()
      else say('We could not skip the suggestions. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Alert
      tone="info"
      action={{ label: 'Continue without suggestions', busy, onClick: () => void skip() }}
    >
      Suggestions are taking too long.
    </Alert>
  )
}
