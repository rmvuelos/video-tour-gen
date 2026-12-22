import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { FileRejection } from 'react-dropzone'
import limits from '../../../../shared/input-limits.json'
import gridIcon from '../assets/icons/grid.svg'
import imageIcon from '../assets/icons/image.svg'
import { toAreaKind, type AreaKind } from '../lib/details'
import { formatBytes } from '../lib/format-bytes'
import { planPageIndex } from '../lib/pdf-pages'
import {
  fullMessage,
  validateFile,
  rejectionMessage,
  sourceProgress,
  type FileKind,
  type RejectionReason,
} from '../lib/upload-rules'
import { useUploader } from '../lib/use-uploader'
import type { UploaderItem } from '../lib/uploader-reducer'
import { useSubmit } from '../lib/use-submit'
import type { Job } from '../lib/uploads'
import { PdfPagePicker } from './PdfPagePicker'
import { SubmitForm, type Details } from './SubmitForm'
import { Alert } from './ui/Alert'
import { ProjectOverview } from './ProjectOverview'
import { Dropzone } from './ui/Dropzone'
import { Eyebrow } from './ui/Eyebrow'
import { FileCard } from './ui/FileCard'

const accept = (types: readonly string[], extra: Record<string, string[]> = {}) => ({
  ...Object.fromEntries(types.map((t) => [t, []])),
  ...extra,
})
// HEIC is accepted in the browser only: it is converted to JPEG before the upload, so the server
// list in input-limits.json does not change. The extensions cover browsers that give no MIME type.
const HEIC_ACCEPT = { 'image/heic': ['.heic'], 'image/heif': ['.heif'] }

const SECTIONS = {
  plan: {
    title: 'Floor plan',
    label: 'Floor plan files',
    button: 'Choose plan',
    icon: gridIcon,
    accept: accept(limits.floorPlan.mimeTypes),
    maxSize: limits.floorPlan.maxBytes,
    help: `PDF, PNG or JPG. One file, up to ${formatBytes(limits.floorPlan.maxBytes)}.`,
  },
  photo: {
    title: 'Photos',
    label: 'Photo files',
    button: 'Choose photos',
    icon: imageIcon,
    accept: accept(limits.photos.mimeTypes, HEIC_ACCEPT),
    maxSize: limits.photos.maxBytes,
    help: `JPG, PNG, WebP or HEIC. ${limits.photos.minCount} to ${limits.photos.maxCount} photos, up to ${formatBytes(limits.photos.maxBytes)} each.`,
  },
} as const

const CODES = { type: 'file-invalid-type', size: 'file-too-large' } as const
const REASONS: Record<string, RejectionReason> = {
  'file-too-large': 'size',
  'too-many-files': 'count',
}

type CardState =
  | { status: 'pending' | 'uploaded' }
  | { status: 'uploading'; progress: number }
  | { status: 'error'; error: string; action?: { label: string; onClick: () => void } }

function cardState(item: UploaderItem, retry: () => void, note: string): CardState {
  if (item.status === 'uploading')
    return { status: 'uploading', progress: (item.progress ?? 0) * 100 }
  if (item.status === 'failed') {
    return { status: 'error', error: item.error ?? '', action: { label: 'Retry', onClick: retry } }
  }
  if (item.status === 'invalid') {
    return { status: 'error', error: [note, item.error].filter(Boolean).join(' ') }
  }
  // `pending` is a finished PUT as far as this screen knows; submit verifies the objects.
  return { status: 'uploaded' }
}

// `from`: the card being replaced; its late focus moves are dropped if the user went elsewhere.
type FocusTarget =
  | { file: string }
  | { item: string; from?: string }
  | { zone: FileKind; from?: string }
  | { invalid: string }

/** Moves the focus to a target; never to a destructive control (Enter on Remove would delete). */
function focusTarget(root: HTMLElement, target: FocusTarget): HTMLElement | null {
  let element: HTMLElement | null | undefined
  if ('zone' in target) {
    const zone = root.querySelector<HTMLElement>(`[data-zone="${target.zone}"]`)
    const button = zone?.querySelector<HTMLElement>('button')
    // A full section keeps its button aria-disabled: land on its heading instead.
    const full =
      button?.getAttribute('aria-disabled') === 'true' || button?.hasAttribute('disabled')
    element = full ? zone?.querySelector<HTMLElement>('h2') : button
  } else {
    const id = 'file' in target ? target.file : 'item' in target ? target.item : target.invalid
    const holder = [...root.querySelectorAll<HTMLElement>('[data-file-id]')].find(
      (el) => el.dataset.fileId === id,
    )
    const control = 'invalid' in target ? '[data-file-error]' : 'button[aria-label^="Remove"]'
    element = 'item' in target ? holder : holder?.querySelector<HTMLElement>(control)
  }
  element?.focus()
  return element ?? null
}

/** True when the focus is nowhere (or on the card being replaced), so moving it takes nothing. */
function focusIsFree(cardId: string, ours: Element | null) {
  const active = document.activeElement
  return (
    !active ||
    active === document.body ||
    active === ours || // where this same replace put it a moment ago
    active.matches('input[data-replace]') || // the picker itself
    active.closest('[data-file-id]')?.getAttribute('data-file-id') === cardId
  )
}

/** The order the lists appear on screen: the plan first, then the photos. */
const inScreenOrder = (items: UploaderItem[]) => [
  ...items.filter((i) => i.kind === 'plan'),
  ...items.filter((i) => i.kind === 'photo'),
]

/** Plan and photo dropzones with their files, wired to useUploader. */
export function Uploader({
  projectId,
  projectName,
  initial,
  onSubmitted,
  onNotEditable,
}: {
  projectId: string
  projectName: string
  initial?: {
    area_m2?: number | null | undefined
    area_kind?: AreaKind | null | undefined
    description?: string | null | undefined
  }
  onSubmitted: (job: Job) => void
  /** The server says the project was already sent: the page reads it again. */
  onNotEditable: () => void
}) {
  const up = useUploader(projectId)
  const root = useRef<HTMLDivElement>(null)
  // What to focus once a removed card is gone: a file id, or a kind for its dropzone button.
  const focusNext = useRef<FocusTarget | null>(null)
  // Where a running replace parked the focus (the dropzone button) until the new card exists.
  const parked = useRef<Element | null>(null)
  const seeded = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const replacing = useRef<UploaderItem | null>(null)
  // Why the file chosen for an invalid card was refused; shown on that card until the next try.
  // Cards whose replace is running: their Replace and Remove wait for it.
  const [replacingIds, setReplacing] = useState<string[]>([])
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null)
  // Kept here, not in the form: a reload of the files must not lose what was typed.
  const [details, setDetails] = useState<Details>({
    area: initial?.area_m2 == null ? '' : String(initial.area_m2),
    areaKind: toAreaKind(initial?.area_kind),
    description: initial?.description ?? '',
  })
  // The page chosen for the plan with that id, and how many pages its PDF has (0: unknown).
  // Keyed by the File, not by the row id: a retry may register the same File under a new id.
  const [choice, setChoice] = useState<{ file: File | null; page: number; pages: number }>({
    file: null,
    page: 0,
    pages: 0,
  })
  const send = useSubmit(projectId, {
    onSubmitted,
    onFileErrors: refuse,
    onStale: up.reload,
    onNotEditable,
  })

  useEffect(() => {
    // A project that comes back from the ingest with invalid files: start at the first one.
    if (!seeded.current && up.phase === 'ready') {
      seeded.current = true
      const first = inScreenOrder(up.items).find((i) => i.status === 'invalid')
      if (first) focusNext.current = { invalid: first.id }
    }
    const target = focusNext.current
    if (!target || !root.current) return
    focusNext.current = null
    if ('from' in target && target.from && !focusIsFree(target.from, parked.current)) return
    const moved = focusTarget(root.current, target)
    parked.current = 'from' in target ? moved : null
  }, [up.items, up.phase])

  // A cancelled picker fires `cancel`, not `change`: forget which card it was opened for.
  useEffect(() => {
    const input = picker.current
    const forget = () => {
      replacing.current = null
    }
    input?.addEventListener('cancel', forget)
    return () => input?.removeEventListener('cancel', forget)
  }, [up.phase])

  function remove(item: UploaderItem) {
    const list = up.items.filter((i) => i.kind === item.kind)
    const at = list.findIndex((i) => i.id === item.id)
    const near = list[at + 1] ?? list[at - 1]
    setRefused(null)
    if (!up.remove(item.id)) return
    focusNext.current = near ? { file: near.id } : { zone: item.kind }
  }

  /** Opens the file picker for the kind of the invalid file; `replaced` takes it from there. */
  function replace(item: UploaderItem) {
    const input = picker.current
    if (!input) return
    setRefused(null)
    replacing.current = item
    input.accept = Object.entries(SECTIONS[item.kind].accept).flat(2).join(',')
    input.click()
  }

  function replaced(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    const old = replacing.current
    replacing.current = null
    event.target.value = '' // so choosing the same file again fires change
    if (!file || !old) return
    const reason = validateFile(file, old.kind)
    if (reason) {
      const text = rejectionMessage(file, old.kind, reason)
      setRefused({ id: old.id, text })
      return up.announce(text)
    }
    setReplacing((ids) => [...ids, old.id])
    void up
      .replace(old.id, file, {
        // The delete went through: if nothing is added, the focus waits at the dropzone button.
        onRemoved: () => {
          focusNext.current = { zone: old.kind, from: old.id }
        },
        onAdded: (id) => {
          focusNext.current = { item: id, from: old.id }
        },
      })
      .then((outcome) => {
        if (outcome === 'busy') up.announce(`${old.filename} is already being replaced.`)
        if (outcome === 'gone') {
          up.announce(`Could not replace ${old.filename}: it is no longer in the list.`)
        }
      })
      .finally(() => setReplacing((ids) => ids.filter((id) => id !== old.id)))
  }

  /** The server refused some files on submit: mark them and move focus to the first on screen. */
  function refuse(errors: { id: string; error: string }[]): boolean {
    const first = inScreenOrder(up.items).find((i) => errors.some((e) => e.id === i.id))
    if (!first) return false
    up.markInvalid(errors)
    focusNext.current = { invalid: first.id }
    return true
  }

  const plan = up.items.find((i) => i.kind === 'plan')
  const localPdf = plan?.file && plan.mime === 'application/pdf' ? plan.file : undefined
  const mine = localPdf && choice.file === localPdf ? choice : { file: null, page: 0, pages: 0 }
  const pageToSend = planPageIndex({
    local: !!plan?.file,
    pages: localPdf ? mine.pages : 0,
    chosen: mine.page,
    saved: plan?.pageIndex ?? null,
  })

  const submitError = send.error && <Alert tone="error">{send.error}</Alert>
  const progress = sourceProgress(up.items)
  const invalid = up.items.filter((i) => i.status === 'invalid').length
  const sending = send.submitting ? 'Sending your files…' : undefined

  // One live region for the upload messages, mounted from the start so announcements are heard
  // (the Textarea's character counter is a separate one).
  const status = (
    <p role="status" aria-label="Upload status" className="sr-only">
      {up.phase === 'loading' ? 'Loading files…' : up.announcement}
    </p>
  )
  if (up.phase === 'loading') {
    return (
      <div>
        {status}
        {submitError}
        <p aria-hidden="true" className="text-body text-fg-muted">
          Loading files…
        </p>
      </div>
    )
  }
  if (up.phase === 'error') {
    return (
      <div>
        {status}
        <Alert tone="error" action={{ label: 'Try again', onClick: up.reload }}>
          {up.loadError}
        </Alert>
      </div>
    )
  }

  return (
    <div ref={root} className="flex flex-col gap-card-gap">
      {status}
      {invalid > 0 && (
        <Alert tone="error" quiet>
          {invalid} {invalid === 1 ? 'file needs' : 'files need'} fixing
        </Alert>
      )}
      {submitError}
      {up.error && <Alert tone="error">{up.error}</Alert>}
      <SubmitForm
        overview={<ProjectOverview name={projectName} progress={progress} />}
        check={up.submit}
        planPageIndex={pageToSend}
        values={details}
        onChange={setDetails}
        submitting={send.submitting}
        onSend={(options) => {
          up.announce('Sending your files…')
          void send.submit(options)
        }}
        announce={up.announce}
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <Eyebrow>Your materials</Eyebrow>
            <Eyebrow>
              {progress.met} of {progress.total} required sources
            </Eyebrow>
          </div>
          <div className="grid grid-cols-1 items-start gap-card-gap @min-dropzones:grid-cols-2">
            {(Object.keys(SECTIONS) as FileKind[]).map((kind) => {
              const s = SECTIONS[kind]
              const slots = up.slots[kind]
              return (
                <section key={kind} className="flex flex-col gap-4">
                  <Dropzone
                    data-zone={kind}
                    title={s.title}
                    titleLevel={2}
                    help={s.help}
                    buttonLabel={s.button}
                    icon={s.icon}
                    accept={s.accept}
                    maxSize={s.maxSize}
                    maxFiles={slots}
                    disabled={slots === 0}
                    {...(slots === 0 && { disabledReason: fullMessage(kind) })}
                    validate={(file) => {
                      const why = validateFile(file, kind)
                      return why && { code: CODES[why], message: why }
                    }}
                    onFilesAccepted={(files) => void up.add(kind, files)}
                    rejectionText={({ file, errors }: FileRejection) =>
                      rejectionMessage(file, kind, REASONS[errors[0]?.code ?? ''] ?? 'type', slots)
                    }
                  />
                  {up.items.some((i) => i.kind === kind) && (
                    <ul role="list" aria-label={s.label} className="flex flex-col gap-3">
                      {up.items
                        .filter((i) => i.kind === kind)
                        .map((item) => (
                          <li
                            key={item.id}
                            data-file-id={item.id}
                            tabIndex={-1}
                            aria-label={item.filename}
                          >
                            <FileCard
                              file={
                                item.file ?? {
                                  name: item.filename,
                                  size: item.size,
                                  type: item.mime,
                                }
                              }
                              {...(item.thumbUrl && { preview: item.thumbUrl })}
                              onPreviewError={up.onThumbError}
                              containPreview={item.kind === 'plan'}
                              onRemove={() => remove(item)}
                              {...((replacingIds.includes(item.id) && {
                                locked: 'Replacing this file…',
                              }) ||
                                (sending && { locked: sending }))}
                              {...cardState(
                                item,
                                () => void up.retry(item.id),
                                refused?.id === item.id ? refused.text : '',
                              )}
                              {...(item.status === 'invalid' && {
                                action: { label: 'Replace', onClick: () => replace(item) },
                              })}
                            />
                          </li>
                        ))}
                    </ul>
                  )}
                  {kind === 'plan' && plan && localPdf && (
                    <PdfPagePicker
                      file={localPdf}
                      selected={mine.page}
                      onSelect={(page) =>
                        setChoice((c) => (c.file === localPdf ? { ...c, page } : c))
                      }
                      onCount={(pages) => setChoice({ file: localPdf, page: 0, pages })}
                      announce={up.announce}
                    />
                  )}
                  {kind === 'plan' && plan && !plan.file && plan.mime === 'application/pdf' && (
                    <p className="text-caption text-fg-muted">
                      Page {pageToSend + 1} is used as the plan.
                      {pageToSend > 0 &&
                        ' To use another page, remove the plan and add the PDF again.'}
                    </p>
                  )}
                </section>
              )
            })}
          </div>
        </div>
      </SubmitForm>
      {/* After the dropzone inputs, which stay the first two file inputs of the page. */}
      <input
        ref={picker}
        type="file"
        data-replace=""
        aria-hidden="true"
        tabIndex={-1}
        className="hidden"
        onChange={replaced}
      />
    </div>
  )
}
