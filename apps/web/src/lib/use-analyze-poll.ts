import { useEffect, useRef, useState } from 'react'
import { getLatestAnalyzeJob } from './uploads'

export const ANALYZE_POLL_MS = 2000
export const ANALYZE_MAX_MS = 3 * 60 * 1000
/** After the cap the poll goes on, slowly, so the page moves by itself when the analysis ends. */
export const ANALYZE_SLOW_POLL_MS = 10_000

/**
 * While the project is `analyzing`: reads it again every `ANALYZE_POLL_MS` (through `onTick`; a
 * tick is skipped while `isReading()` says a read is still in flight) and says whether the
 * analysis is stuck: the wait passed `ANALYZE_MAX_MS`, or the job is stale or failed (that one
 * goes away if the job recovers). Past the cap it reads every `ANALYZE_SLOW_POLL_MS`. Stops with
 * the status and on unmount.
 */
export function useAnalyzePoll(
  projectId: string,
  analyzing: boolean,
  onTick: () => void,
  isReading: () => boolean = () => false,
) {
  const [late, setLate] = useState(false)
  const [jobBad, setJobBad] = useState(false)
  // callbacks may change on every render: they must not restart the count
  const callbacks = useRef({ onTick, isReading })
  useEffect(() => {
    callbacks.current = { onTick, isReading }
  })

  useEffect(() => {
    if (!analyzing) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let elapsed = 0
    let jobPending = false
    const delay = () => (elapsed >= ANALYZE_MAX_MS ? ANALYZE_SLOW_POLL_MS : ANALYZE_POLL_MS)
    const tick = () => {
      elapsed += delay()
      if (elapsed >= ANALYZE_MAX_MS) setLate(true)
      if (!callbacks.current.isReading()) callbacks.current.onTick()
      if (!jobPending) {
        jobPending = true
        getLatestAnalyzeJob(projectId, controller.signal).then(
          (job) => {
            jobPending = false
            if (!controller.signal.aborted) setJobBad(job.stale || job.status === 'failed')
          },
          () => {
            jobPending = false // a failed read is not a stuck job: the next tick asks again
          },
        )
      }
      timer = setTimeout(tick, delay())
    }
    timer = setTimeout(tick, delay())
    return () => {
      controller.abort()
      clearTimeout(timer)
      setLate(false)
      setJobBad(false)
    }
  }, [projectId, analyzing])

  return late || jobBad
}
