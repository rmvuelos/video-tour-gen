import { useRef, useState, type KeyboardEvent } from 'react'
import { parseNumber } from '../../lib/preflight/limits'
import { Field } from '../ui/Field'
import { FIELD_CLASS, Input } from '../ui/Input'

/** 2.5 -> "2.50"; a value with millimetres keeps them. */
function formatMetres(v: number): string {
  const text = v.toFixed(2)
  return Math.abs(Number(text) - v) < 5e-4 ? text : v.toFixed(3)
}

type TextProps = {
  label: string
  value: string
  /** The message when `text` is not acceptable, or null. */
  validate: (text: string) => string | null
  onCommit: (text: string) => void
  unit?: string
  help?: string
  maxLength?: number
}

/**
 * A text input that keeps what is typed until Enter or blur, then checks it: a wrong value stays
 * on screen with its message (WCAG 3.3.1) and the scene never sees it. Esc brings the old one
 * back. One typed edit is one history step, not one per key.
 */
export function EditField({ label, value, validate, onCommit, unit, help, maxLength }: TextProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorNonce, setErrorNonce] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const revert = () => {
    setDraft(null)
    setError(null)
  }
  function commit(key?: string) {
    if (draft === null) return
    const problem = validate(draft)
    setError(problem)
    if (problem !== null) {
      setErrorNonce((n) => n + 1)
      // Enter keeps the person on the field they are fixing; a blur leaves them where they went
      if (key === 'Enter') box.current?.querySelector('input')?.focus()
      return
    }
    setDraft(null)
    onCommit(draft)
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') commit('Enter')
    if (e.key === 'Escape' && draft !== null) {
      revert()
    }
  }
  return (
    <Field
      label={unit ? `${label} (${unit})` : label}
      {...(help ? { help } : {})}
      {...(error ? { error, errorNonce } : {})}
    >
      {(control) => (
        <div ref={box} className="relative">
          <Input
            {...control}
            value={draft ?? value}
            maxLength={maxLength}
            inputMode={unit ? 'decimal' : 'text'}
            autoComplete="off"
            className={unit ? 'pr-10' : ''}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => commit()}
            onKeyDown={onKeyDown}
          />
          {unit && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-body text-fg-muted"
            >
              {unit}
            </span>
          )}
        </div>
      )}
    </Field>
  )
}

type NumberProps = {
  label: string
  unit?: string
  help?: string
  value: number
  validate: (n: number) => string | null
  onCommit: (n: number) => void
}

/** A number with its unit always shown (metres unless said). A value equal to the current one does nothing. */
export function NumberField({ label, unit = 'm', help, value, validate, onCommit }: NumberProps) {
  const read = (text: string) => parseNumber(text)
  return (
    <EditField
      label={label}
      unit={unit}
      {...(help ? { help } : {})}
      value={formatMetres(value)}
      validate={(text) => {
        const n = read(text)
        return n === null ? 'Enter a number' : validate(n)
      }}
      onCommit={(text) => {
        const n = read(text)!
        if (Math.abs(n - value) > 1e-9) onCommit(n)
      }}
    />
  )
}

export function SelectField({
  label,
  name,
  help,
  value,
  options,
  onChange,
}: {
  label: string
  name?: string
  help?: string
  value: string
  options: readonly (readonly [string, string])[]
  onChange: (value: string) => void
}) {
  return (
    <Field label={label} {...(help ? { help } : {})}>
      {(control) => (
        <select
          {...control}
          {...(name ? { name } : {})}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`h-field ${FIELD_CLASS}`}
        >
          {options.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}
