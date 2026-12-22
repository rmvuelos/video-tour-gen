import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { ApiRequestError } from './api'
import { preparePhotos } from './prepare-photos'
import { PutUploadError, putUpload } from './put-upload'
import { canSubmit, errorCodeMessage, remainingSlots, type FileKind } from './upload-rules'
import {
  initialState,
  uploaderReducer,
  type UploaderAction,
  type UploaderItem,
} from './uploader-reducer'
import { useResign } from './use-resign'
import { deleteFile, listFiles, registerFiles, type UploadTarget } from './uploads'

const MAX_PARALLEL = 3
// The signed URL lives 2 h; storage answers 400/403 once it has expired.
const EXPIRED_URL = new Set([400, 403])
const KINDS: FileKind[] = ['plan', 'photo']

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
const isNotFound = (e: unknown) => e instanceof ApiRequestError && e.status === 404

const PUT_MESSAGES = {
  invalid_url: 'The upload address is not valid. Remove the file and add it again.',
  network_error: 'Could not reach the server. Check your connection and retry.',
  timeout: 'The upload took too long. Try again.',
  http_error: 'The upload was rejected. Try again.',
}

function messageFor(e: unknown): string {
  if (e instanceof PutUploadError) return PUT_MESSAGES[e.code]
  if (!(e instanceof ApiRequestError)) return errorCodeMessage(null)
  if (e.status === 429) return 'Too many requests. Wait a moment and try again.'
  if (!e.details?.length) return errorCodeMessage(e.code)
  const named = e.details.map((d) =>
    errorCodeMessage(d.code, typeof d.filename === 'string' ? d.filename : undefined),
  )
  return [...new Set(named)].join(' ')
}

/** Runs at most `limit` tasks at once; the rest wait in order. */
function createQueue(limit: number) {
  const waiting: (() => void)[] = []
  let running = 0
  const next = () => {
    while (running < limit && waiting.length) waiting.shift()!()
  }
  return <T>(task: () => Promise<T>, fallback: T) =>
    new Promise<T>((resolve) => {
      waiting.push(() => {
        running++
        void task()
          .catch(() => fallback)
          .then((result) => {
            running--
            resolve(result)
            next()
          })
      })
      next()
    })
}

type Send = (action: UploaderAction) => void
type ReplaceHooks = { onRemoved?: () => void; onAdded?: (id: string) => void }
type PutResult = { kind: 'done' | 'aborted' } | { kind: 'failed' | 'expired'; message: string }
type Result = 'done' | 'failed' | 'aborted'

/** One announcement for a batch: the list's uploaded count, or how many failed (one names itself). */
function announceUploads(kind: FileKind, count: number, results: Result[], send: Send) {
  const done = results.filter((r) => r === 'done').length
  const failed = results.filter((r) => r === 'failed').length
  if (count > 0 && done === count) {
    send({ type: 'announceUploaded', kind })
  } else if (failed > 1) {
    send({ type: 'announce', text: `${failed} files failed to upload.` })
  }
}

/** `target` is null once the row was deleted and the file still has to be registered again. */
type Local = { ctl: AbortController; file: File; kind: FileKind; target: UploadTarget | null }

/**
 * State of the uploader screen: the project's files plus browser uploads in flight.
 * Retry choice: the backend cannot re-sign an existing row, so when the stored URL was refused
 * with 400/403 (expired) the row is deleted and registered again, once; any other failure re-PUTs
 * the same URL. If that register fails, the next Retry goes straight to register.
 */
export function useUploader(projectId: string) {
  const [state, dispatch] = useReducer(uploaderReducer, initialState)
  const [reloadKey, setReloadKey] = useState(0)
  const scopeRef = useRef<AbortController | null>(null)
  const locals = useRef(new Map<string, Local>())
  const itemsRef = useRef(state.items)
  const replacing = useRef(new Set<string>())
  const [schedule] = useState(() => createQueue(MAX_PARALLEL))

  useEffect(() => {
    itemsRef.current = state.items
  })

  useEffect(() => {
    const scope = new AbortController()
    scopeRef.current = scope
    const pending = locals.current
    dispatch({ type: 'loading' })
    listFiles(projectId, scope.signal).then(
      ({ files }) =>
        dispatch({
          type: 'loaded',
          items: files.map(({ error_code, ...f }) => ({
            id: f.id,
            kind: f.kind,
            filename: f.filename,
            size: f.size,
            mime: f.mime,
            status: f.status,
            pageIndex: f.page_index ?? undefined,
            thumbUrl: f.thumb_url ?? undefined,
            // The card already shows the file name, so the message does not repeat it.
            ...(f.status === 'invalid' && { error: errorCodeMessage(error_code) }),
          })),
        }),
      (e: unknown) => {
        if (!isAbort(e)) dispatch({ type: 'loadFailed', error: messageFor(e) })
      },
    )
    return () => {
      scope.abort()
      pending.forEach((l) => l.ctl.abort())
      pending.clear()
    }
  }, [projectId, reloadKey])

  const uploading = state.items.some((i) => i.status === 'uploading')
  useEffect(() => {
    if (!uploading) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [uploading])

  /** The scope of the current project and a dispatch that stops once that scope is aborted. */
  const startOperation = useCallback((): { scope: AbortController; send: Send } => {
    const scope = (scopeRef.current ??= new AbortController())
    return {
      scope,
      send: (action) => {
        if (!scope.signal.aborted) dispatch(action)
      },
    }
  }, [])

  /** One PUT of a stored local file. */
  const putOnce = useCallback(async (id: string, send: Send): Promise<PutResult> => {
    const local = locals.current.get(id)
    if (!local || local.ctl.signal.aborted) return { kind: 'aborted' }
    const { ctl, file, target } = local
    if (!target) return { kind: 'expired', message: errorCodeMessage(null) }
    try {
      await putUpload(target.upload_url, target.headers, file, {
        signal: ctl.signal,
        onProgress: (progress) => send({ type: 'progress', id, progress }),
      })
      locals.current.delete(id)
      send({ type: 'done', id })
      return { kind: 'done' }
    } catch (e) {
      if (isAbort(e)) return { kind: 'aborted' }
      const expired = e instanceof PutUploadError && EXPIRED_URL.has(e.status)
      return { kind: expired ? 'expired' : 'failed', message: messageFor(e) }
    }
  }, [])

  /** Deletes the row (if still there) and registers the file again. Returns the new id. */
  const reregister = useCallback(
    async (id: string, scope: AbortController, send: Send): Promise<string | undefined> => {
      let local = locals.current.get(id)
      if (!local) return undefined
      const { file, kind } = local
      try {
        if (local.target) {
          await deleteFile(projectId, id, scope.signal).catch((e: unknown) => {
            if (!isNotFound(e)) throw e
          })
          local = { ...local, target: null }
          locals.current.set(id, local)
        }
        const { files } = await registerFiles(
          projectId,
          [{ kind, filename: file.name, size: file.size, mime: file.type }],
          scope.signal,
        )
        const fresh = files[0]!
        if (locals.current.get(id) !== local || local.ctl.signal.aborted) {
          // Removed (or the screen left) while registering: do not keep the new row.
          deleteFile(projectId, fresh.file_id).catch(() => undefined)
          return undefined
        }
        locals.current.delete(id)
        locals.current.set(fresh.file_id, { ctl: new AbortController(), file, kind, target: fresh })
        send({ type: 'replaceId', oldId: id, id: fresh.file_id })
        return fresh.file_id
      } catch (e) {
        if (!isAbort(e)) send({ type: 'failed', id, error: messageFor(e) })
        return undefined
      }
    },
    [projectId],
  )

  const upload = useCallback(
    async (
      firstId: string,
      canReregister: boolean,
      scope: AbortController,
      send: Send,
    ): Promise<Result> => {
      let id = firstId
      let outcome = await putOnce(id, send)
      if (outcome.kind === 'expired' && canReregister) {
        const fresh = await reregister(id, scope, send)
        if (!fresh) return 'failed'
        id = fresh
        outcome = await putOnce(id, send)
      }
      if (outcome.kind === 'failed' || outcome.kind === 'expired') {
        send({ type: 'failed', id, error: outcome.message })
        return 'failed'
      }
      return outcome.kind
    },
    [putOnce, reregister],
  )

  /** Registers a whole drop in one request; returns the new items (none on error). */
  const registerDrop = useCallback(
    async (
      kind: FileKind,
      files: File[],
      scope: AbortController,
      send: Send,
      onAdded?: (ids: string[]) => void,
    ) => {
      const count = files.length
      send({ type: 'error', error: null })
      send({ type: 'registering', kind, count })
      try {
        const request = files.map((f) => ({ kind, filename: f.name, size: f.size, mime: f.type }))
        const { files: targets } = await registerFiles(projectId, request, scope.signal)
        if (scope.signal.aborted) {
          // The project changed meanwhile: free the rows instead of uploading into them.
          targets.forEach((t) => deleteFile(projectId, t.file_id).catch(() => undefined))
          return []
        }
        const items: UploaderItem[] = targets.map((target, i) => {
          const file = files[i]!
          locals.current.set(target.file_id, { ctl: new AbortController(), file, kind, target })
          return {
            id: target.file_id,
            kind,
            filename: file.name,
            size: file.size,
            mime: file.type,
            status: 'uploading',
            progress: 0,
            file,
          }
        })
        onAdded?.(items.map((i) => i.id))
        send({ type: 'added', items })
        return items
      } catch (e) {
        if (!isAbort(e)) send({ type: 'error', error: messageFor(e) })
        return []
      } finally {
        send({ type: 'registerEnded', kind, count })
      }
    },
    [projectId],
  )

  const add = useCallback(
    async (kind: FileKind, files: File[]) => {
      if (files.length === 0) return
      const { scope, send } = startOperation()
      const ready =
        kind === 'photo'
          ? await preparePhotos(files, (text) => send({ type: 'announce', text }))
          : { files, failures: [] }
      const items = ready.files.length ? await registerDrop(kind, ready.files, scope, send) : []
      // After the register, which clears the error: the dropped photos are the news.
      if (ready.failures.length) send({ type: 'error', error: ready.failures.join(' ') })
      const results = await Promise.all(
        items.map((i) => schedule(() => upload(i.id, false, scope, send), 'failed' as Result)),
      )
      announceUploads(kind, items.length, results, send)
    },
    [registerDrop, schedule, startOperation, upload],
  )

  /**
   * Replaces an invalid file: the delete must finish first (a 404 counts), so the new file never
   * competes with it for a slot; only then is the new one registered and uploaded.
   */
  const replace = useCallback(
    async (
      id: string,
      file: File,
      { onRemoved, onAdded }: ReplaceHooks = {},
    ): Promise<'replaced' | 'failed' | 'gone' | 'busy'> => {
      const item = itemsRef.current.find((i) => i.id === id)
      if (!item) return 'gone'
      if (replacing.current.has(id)) return 'busy'
      replacing.current.add(id)
      const { scope, send } = startOperation()
      try {
        send({ type: 'error', error: null })
        // Before the delete: a photo that cannot be converted must not cost the user the old file.
        let next = file
        if (item.kind === 'photo') {
          const ready = await preparePhotos([file], (text) => send({ type: 'announce', text }))
          if (!ready.files[0]) {
            send({ type: 'error', error: ready.failures.join(' ') })
            return 'failed'
          }
          next = ready.files[0]
        }
        try {
          await deleteFile(projectId, id, scope.signal)
        } catch (e) {
          // Leaving the project (abort) ends the replace; a 404 means it is gone already.
          if (isAbort(e)) return 'failed'
          if (!isNotFound(e)) {
            send({ type: 'error', error: messageFor(e) })
            send({ type: 'announce', text: `Could not replace ${item.filename}.` })
            return 'failed'
          }
        }
        onRemoved?.()
        send({ type: 'removed', id })
        const added = await registerDrop(item.kind, [next], scope, send, ([fresh]) =>
          onAdded?.(fresh!),
        )
        if (added.length === 0) {
          send({ type: 'announce', text: `Could not replace ${item.filename}.` })
          return 'failed'
        }
        const results = await Promise.all(
          added.map((i) => schedule(() => upload(i.id, false, scope, send), 'failed' as Result)),
        )
        announceUploads(item.kind, added.length, results, send)
        return 'replaced'
      } finally {
        replacing.current.delete(id)
      }
    },
    [projectId, registerDrop, schedule, startOperation, upload],
  )

  const retry = useCallback(
    async (id: string) => {
      if (!locals.current.has(id)) return
      const { scope, send } = startOperation()
      send({ type: 'uploading', id })
      await schedule(() => upload(id, true, scope, send), 'failed' as Result)
    },
    [schedule, startOperation, upload],
  )

  /** Drops the item at once; the delete runs after. Returns false if there is no such item. */
  const remove = useCallback(
    (id: string): boolean => {
      const index = itemsRef.current.findIndex((i) => i.id === id)
      const item = itemsRef.current[index]
      if (!item) return false
      const { scope, send } = startOperation()
      const local = locals.current.get(id)
      local?.ctl.abort()
      locals.current.delete(id)
      send({ type: 'removed', id })
      deleteFile(projectId, id, scope.signal).catch((e: unknown) => {
        if (isAbort(e) || isNotFound(e)) return
        // Rollback: an upload we stopped can be retried from its row, which still exists.
        if (local) locals.current.set(id, { ...local, ctl: new AbortController() })
        send({ type: 'restore', item, index, error: messageFor(e) })
      })
      return true
    },
    [projectId, startOperation],
  )

  /** Marks files the server refused on submit (422), each with its own message. */
  const markInvalid = useCallback(
    (errors: { id: string; error: string }[]) => dispatch({ type: 'invalidated', errors }),
    [],
  )

  const announce = useCallback((text: string) => dispatch({ type: 'announce', text }), [])

  const reload = useCallback(() => setReloadKey((k) => k + 1), [])

  /** Lists the files again only to swap the expired thumbnail URLs; nothing else changes. */
  const refreshThumbs = useCallback(() => {
    const { scope, send } = startOperation()
    listFiles(projectId, scope.signal).then(
      ({ files }) =>
        send({
          type: 'thumbs',
          // Only real URLs: a file without one keeps what it has.
          urls: Object.fromEntries(
            files.flatMap((f) => (f.thumb_url ? [[f.id, f.thumb_url]] : [])),
          ),
        }),
      () => undefined, // best effort: the cards keep their icon
    )
  }, [projectId, startOperation])
  const onThumbError = useResign(refreshThumbs)

  const counts = Object.fromEntries(
    KINDS.map((k) => [k, state.items.filter((i) => i.kind === k).length]),
  ) as Record<FileKind, number>
  const slots = Object.fromEntries(
    KINDS.map((k) => [k, remainingSlots(k, counts[k] + state.registering[k])]),
  ) as Record<FileKind, number>

  return {
    phase: state.phase,
    loadError: state.loadError,
    error: state.error,
    items: state.items,
    announcement: state.announcement,
    counts,
    slots,
    submit: canSubmit(state.items),
    reload,
    onThumbError,
    markInvalid,
    announce,
    add,
    replace,
    retry,
    remove,
  }
}
