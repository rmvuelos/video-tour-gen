import { useState, type FormEvent } from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { actions } from '../../lib/preflight/editor'
import { parseNumber, validateNewWall } from '../../lib/preflight/limits'
import { enclosedSpaces } from '../../lib/preflight/regions'
import { wallThickness } from '../../lib/preflight/tools'
import { polygonArea } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Input } from '../ui/Input'

type Props = {
  /** Called with the text to announce once the element exists and is selected. */
  onAdded: (text: string) => void
}

const FIELDS = ['From x', 'From y', 'To x', 'To y'] as const
type Values = Record<(typeof FIELDS)[number], string>
const EMPTY: Values = { 'From x': '', 'From y': '', 'To x': '', 'To y': '' }

/** The keyboard way to draw a wall (WCAG 2.1.1): its two ends, in metres. */
export function AddWallForm({ onAdded }: Props) {
  const { state, dispatch } = usePreflight()
  const [values, setValues] = useState<Values>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)

  function submit(e: FormEvent) {
    e.preventDefault()
    const numbers = FIELDS.map((f) => parseNumber(values[f]))
    const bad = Object.fromEntries(
      FIELDS.flatMap((f, i) => (numbers[i] === null ? [[f, 'Enter a number']] : [])),
    )
    setErrors(bad)
    setFormError(null)
    if (Object.keys(bad).length > 0) return
    const [a, b] = [numbers.slice(0, 2) as Point, numbers.slice(2) as Point]
    const problem = validateNewWall(a, b)
    if (problem) return setFormError(problem)
    dispatch(actions.addWall(a, b, wallThickness(state.scene, a, b)))
    setValues(EMPTY)
    onAdded(`Wall added, ${Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(2)} m`)
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4">
        {FIELDS.map((name) => (
          <Field
            key={name}
            label={`${name} (m)`}
            {...(errors[name] ? { error: errors[name] } : {})}
          >
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                autoComplete="off"
                value={values[name]}
                onChange={(e) => setValues({ ...values, [name]: e.target.value })}
              />
            )}
          </Field>
        ))}
      </div>
      {formError && (
        <p role="alert" className="text-caption font-medium text-danger">
          {formError}
        </p>
      )}
      <Button type="submit" variant="secondary" className="self-start">
        Add wall
      </Button>
    </form>
  )
}

/** The closed loops of walls that have no room yet, each with a button that makes it one. */
export function AddRoomList({ onAdded }: Props) {
  const { state, dispatch } = usePreflight()
  const spaces = enclosedSpaces(state.scene)
  if (spaces.length === 0) {
    return <p className="text-body text-fg-muted">Every closed space of walls already is a room.</p>
  }
  return (
    <ul aria-label="Closed spaces" className="flex flex-col gap-2">
      {spaces.map((polygon, i) => {
        const area = `${polygonArea(polygon).toFixed(1)} m²`
        return (
          <li key={i} className="flex items-center justify-between gap-2 text-body text-fg">
            <span>{`Closed space ${i + 1} · ${area}`}</span>
            <Button
              variant="secondary"
              aria-label={`Add room, ${area}`}
              onClick={() => {
                dispatch(actions.addRoom(polygon))
                onAdded(`Room added, ${area}`)
              }}
            >
              Add room
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
