// What the pre-flight step opens with: the draft (or the first one, made from the ingest), the
// signed derivative of the plan and the signed thumbnail of each photo. Never an original: the
// list only signs derivatives. Signed URLs live 15 min, so the files are listed again when one
// fails or the tab comes back; the draft is read once and never replaced from under the editor.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiRequestError } from '../api'
import { getSceneDraft, getSceneVersion } from '../scene'
import type { Scene } from '../scene/schema'
import { getLatestJob, listFiles, type ProjectFile } from '../uploads'
import { useResign } from '../use-resign'
import { initialScene } from './initial-scene'
import { deepEqual } from './same'
import type { PhotoHints } from './photo-hints'
import { asThumbUrl, type ThumbUrl } from './thumb-url'

type Loaded = {
  revision: number
  scene: Scene
  fresh: boolean
  /** The latest approved version and its scene; null while the project was never approved. */
  version: { number: number; scene: Scene } | null
  files: ProjectFile[]
}
export type Source = Omit<Loaded, 'files'> & {
  planUrl: string | null
  photoThumbs: Record<string, ThumbUrl>
  /** What the classifier saw in each photo (none without a model, or when it could not read one). */
  photoHints: PhotoHints
}

const valid = (f: { status: string }) => f.status === 'valid'

/** `null` when nothing was approved yet (404); any other failure throws. */
async function latestVersion(projectId: string, signal: AbortSignal) {
  try {
    const { version, scene } = await getSceneVersion(projectId, 'latest', signal)
    return { number: version, scene }
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null
    throw error
  }
}

async function load(projectId: string, signal: AbortSignal): Promise<Loaded> {
  const [draft, { files }] = await Promise.all([
    getSceneDraft(projectId, signal),
    listFiles(projectId, signal),
  ])
  const found = draft ? await latestVersion(projectId, signal) : null
  // the same scene, not just an equal one: an edit is then a scene that is not the version's
  const version =
    found && draft && deepEqual(found.scene, draft.scene) ? { ...found, scene: draft.scene } : found
  if (draft) return { revision: draft.revision, scene: draft.scene, fresh: false, version, files }
  // nothing analysed it: the first draft is the plan and the photos, and its first save is revision 0
  const job = await getLatestJob(projectId, signal)
  const plan = job.files.find((f) => f.kind === 'plan' && valid(f))
  if (!plan?.width || !plan.height) throw new Error('The project has no plan to start from.')
  const photoIds = job.files.filter((f) => f.kind === 'photo' && valid(f)).map((f) => f.id)
  const scene = initialScene({
    planFileId: plan.id,
    widthPx: plan.width,
    heightPx: plan.height,
    photoIds,
  })
  return { revision: 0, scene, fresh: true, version: null, files }
}

function toSource({ files, ...rest }: Loaded): Source {
  const photoThumbs: Record<string, ThumbUrl> = {}
  const photoHints: PhotoHints = {}
  for (const f of files) {
    if (f.kind !== 'photo' || !valid(f)) continue
    if (f.thumb_url) photoThumbs[f.id] = asThumbUrl(f.thumb_url)
    if (f.room_hint) photoHints[f.id] = f.room_hint
  }
  const plan = files.find((f) => f.kind === 'plan' && valid(f))
  return { ...rest, planUrl: plan?.plan_url ?? plan?.thumb_url ?? null, photoThumbs, photoHints }
}

export function usePreflightSource(projectId: string) {
  const [loaded, setLoaded] = useState<Loaded | 'failed' | null>(null)
  const [reads, setReads] = useState(0)
  const [signs, setSigns] = useState(0)
  // a retry after a failure keeps showing it (busy) until the answer comes; a reload over a draft
  // empties the source, so whatever is built on it starts over
  const [reading, setReading] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    load(projectId, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return
        setLoaded(result)
        setReading(false)
      },
      () => {
        if (controller.signal.aborted) return
        setLoaded('failed')
        setReading(false)
      },
    )
    return () => controller.abort()
  }, [projectId, reads])

  useEffect(() => {
    if (signs === 0) return
    const controller = new AbortController()
    listFiles(projectId, controller.signal).then(
      ({ files }) => {
        if (controller.signal.aborted) return
        setLoaded((now) => (now && now !== 'failed' ? { ...now, files } : now))
      },
      () => undefined, // what is on screen stays; the next failure asks again
    )
    return () => controller.abort()
  }, [projectId, signs])

  const refresh = useCallback(() => setSigns((n) => n + 1), [])
  const onThumbError = useResign(refresh)
  const reload = useCallback(() => {
    setReading(true)
    setLoaded((now) => (now === 'failed' ? now : null))
    setReads((n) => n + 1)
  }, [])
  const source = useMemo(
    () => (loaded && loaded !== 'failed' ? toSource(loaded) : loaded),
    [loaded],
  )
  return { source, reading, reload, refresh, onThumbError }
}
