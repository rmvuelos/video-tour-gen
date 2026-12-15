import { useId, useRef, useState, type ReactNode, type SubmitEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  areaError,
  type AreaKind,
  DESCRIPTION_MAX,
  descriptionError,
  parseArea,
} from '../lib/details'
import type { SubmitOptions } from '../lib/uploads'
import { DetailsCard } from './DetailsCard'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Textarea } from './ui/Textarea'

export type Details = { area: string; areaKind: AreaKind; description: string }

const AREA_KINDS: { value: AreaKind; label: string }[] = [
  { value: 'useful', label: 'Usable area' },
  { value: 'built', label: 'Built area' },
]

type Props = {
  /** The dropzones and their files, above the optional details. */
  children: ReactNode
  /** The summary card, beside the dropzones on wide screens. */
  overview: ReactNode
  /** From `canSubmit`: why sending is blocked, or ok. */
  check: { ok: true } | { ok: false; reason: string }
  /** The 0-based PDF page of the floor plan to send (0 for an image). */
  planPageIndex: number
  values: Details
  onChange: (values: Details) => void
  submitting: boolean
  onSend: (options: SubmitOptions) => void
  /** Text for the shared live region (why a blocked press did nothing). */
  announce: (text: string) => void
}

/** The whole upload form: the files, the optional details and the bar with the send button. */
export function SubmitForm({
  children,
  overview,
  check,
  planPageIndex,
  values,
  onChange,
  submitting,
  onSend,
  announce,
}: Props) {
  // Errors show after the first blur or send attempt, then follow the text.
  const [touched, setTouched] = useState({ area: false, description: false })
  // Open from the start when the project already has details.
  const [open, setOpen] = useState(() => values.area !== '' || values.description !== '')
  const areaInput = useRef<HTMLInputElement>(null)
  const descriptionInput = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()
  const kindHelpId = useId()

  const shownAreaError = touched.area ? areaError(values.area) : undefined
  const shownDescriptionError = touched.description
    ? descriptionError(values.description)
    : undefined
  const blocked = !check.ok || submitting

  /** Opens the details first (flushed), so a hidden field can take the focus. */
  function focusField(field: 'area' | 'description') {
    flushSync(() => setOpen(true))
    ;(field === 'area' ? areaInput : descriptionInput).current?.focus()
  }

  function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (blocked) {
      if (!check.ok && !submitting) announce(check.reason)
      return
    }
    setTouched({ area: true, description: true })
    const parsed = parseArea(values.area)
    if (areaError(values.area) || parsed.value === undefined) return focusField('area')
    if (descriptionError(values.description)) return focusField('description')
    onSend({
      plan_page_index: planPageIndex,
      area_m2: parsed.value,
      area_kind: parsed.value === null ? null : values.areaKind,
      description: values.description.trim() ? values.description : null,
    })
  }

  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-8">
      <div className="@container">
        <div className="grid grid-cols-1 gap-x-card gap-y-card-gap @min-summary:grid-cols-[minmax(0,1fr)_var(--spacing-summary)]">
          <div className="@container flex min-w-0 flex-col gap-stack">
            {children}
            <DetailsCard open={open} onToggle={() => setOpen((o) => !o)}>
              <Field
                label="Area (m²)"
                help="Helps place the walls to scale."
                {...(shownAreaError && { error: shownAreaError })}
              >
                {(control) => (
                  <Input
                    {...control}
                    ref={areaInput}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={values.area}
                    onChange={(e) => onChange({ ...values, area: e.target.value })}
                    onBlur={() => setTouched((t) => ({ ...t, area: true }))}
                  />
                )}
              </Field>
              <fieldset className="flex flex-col gap-2" aria-describedby={kindHelpId}>
                <legend className="mb-2 text-label font-medium text-fg">Area type</legend>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {AREA_KINDS.map(({ value, label }) => (
                    <label
                      key={value}
                      className="flex min-h-6 items-center gap-2 text-body text-fg"
                    >
                      <input
                        type="radio"
                        name={`${kindHelpId}-kind`}
                        value={value}
                        checked={values.areaKind === value}
                        onChange={() => onChange({ ...values, areaKind: value })}
                        className="size-5 shrink-0 appearance-none rounded-full border-2 border-field-border bg-surface checked:border-[6px] checked:border-accent"
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <p id={kindHelpId} className="text-caption text-fg-muted">
                  Usable area is the floor space inside the walls. Built area also counts the walls
                  and shared spaces. Only used when you enter an area.
                </p>
              </fieldset>
              <Field
                label="Description"
                {...(shownDescriptionError && { error: shownDescriptionError })}
              >
                {(control) => (
                  <Textarea
                    {...control}
                    ref={descriptionInput}
                    maxLength={DESCRIPTION_MAX}
                    value={values.description}
                    onChange={(e) => onChange({ ...values, description: e.target.value })}
                    onBlur={() => setTouched((t) => ({ ...t, description: true }))}
                  />
                )}
              </Field>
            </DetailsCard>
          </div>
          {overview}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-t border-line pt-4">
        <p className="text-label text-fg-muted">Secure uploads · PDF, PNG, JPG and WebP accepted</p>
        <div className="flex w-full flex-wrap items-center justify-end gap-x-6 gap-y-2 sm:w-auto">
          <p id={hintId} className="text-body text-fg-muted">
            {submitting
              ? 'Sending your files…'
              : check.ok
                ? 'All files are uploaded.'
                : check.reason}
          </p>
          {/* Becomes "Continue to preflight" when the preflight step ships (D-09). */}
          <Button
            type="submit"
            variant="cta"
            className="max-sm:w-full"
            aria-describedby={hintId}
            {...(blocked && { 'aria-disabled': true })}
          >
            Check my files
          </Button>
        </div>
      </div>
    </form>
  )
}
