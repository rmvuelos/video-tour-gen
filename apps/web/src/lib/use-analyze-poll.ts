import { useEffect, useState } from 'react'
import { getLatestAnalyzeJob } from './uploads'

export const ANALYZE_POLL_MS = 2000
export const ANALYZE_MAX_MS = 3 * 60 * 1000

/**
 * While the project is `analyzing`: reads it again every `ANALYZE_POLL_MS` (through `onTick`) and
 * says whether the analysis is stuck, because the wait passed `ANALYZE_MAX_MS` or the job is
 * stale or failed. Stops with the status and on unmount.
 */
export function useAnalyzePoll(projectId: string, analyzing: boolean, onTick: () => void) {
  const [stuck, setStuck] = useState(false)

  useEffect(() => {
    if (!analyzing) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let ticks = 0
    const tick = () => {
      ticks += 1
      onTick()
      getLatestAnalyzeJob(projectId, controller.signal).then(
        (job) => {
          if (controller.signal.aborted) return
          if (job.stale || job.status === 'failed') setStuck(true)
        },
        () => undefined, // a failed read is not a stuck job: the next tick asks again
      )
      if (ticks * ANALYZE_POLL_MS >= ANALYZE_MAX_MS) setStuck(true)
      else timer = setTimeout(tick, ANALYZE_POLL_MS)
    }
    timer = setTimeout(tick, ANALYZE_POLL_MS)
    return () => {
      controller.abort()
      clearTimeout(timer)
      setStuck(false)
    }
  }, [projectId, analyzing, onTick])

  return stuck
}
