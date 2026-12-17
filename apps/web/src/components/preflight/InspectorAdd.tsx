import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { actions } from '../../lib/preflight/editor'
import { parseNumber, validateNewRoom, validateNewWall } from '../../lib/preflight/limits'
import { enclosedSpaces } from '../../lib/preflight/regions'
import { wallThickness } from '../../lib/preflight/tools'
import { polygonArea } from '../../lib/scene/geometry'
import type { Point, Scene } from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Input } from '../ui/Input'

type Props = {
  /** Called with the text to announce once the element exists and is selected. */
  onAdded: (text: string) => void
}

export type Coord = { name: string; label: string; value: string; bad: boolean }

/** A coordinate in metres. A wrong one is flagged, not announced: the form has one summary. */
export function CoordField({
  name,
  label,
  value,
  bad,
  unit = 'm',
  autoFocus,
  required,
  errorId,
  onChange,
}: Coord & {
  unit?: string
  autoFocus?: boolean
  required?: boolean
  /** The message that explains `bad`, so a screen reader reads it with the field. */
  errorId?: string
  onChange: (v: string) => void
}) {
  return (
    <Field label={`${label} (${unit})`} {...(required ? { required } : {})}>
      {(control) => (
        <Input
          {...control}
          name={name}
          data-autofocus={autoFocus || undefined}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          aria-invalid={bad ? true : undefined}
          aria-describedby={bad && errorId ? errorId : control['aria-describedby']}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  )
}

/** The numbers of a form, or the names of the ones that are not numbers. */
export function readNumbers(fields: { label: string; value: string }[]) {
  const numbers = fields.map((f) => parseNumber(f.value))
  const bad = numbers.flatMap((n, i) => (n === null ? [i] : []))
  return { numbers: numbers as number[], bad }
}

export const summary = (fields: { label: string }[], bad: number[]) =>
  `Enter a number in ${bad.map((i) => fields[i]!.label).join(', ')}`

/** `nonce` changes when the same message is raised again, so it is announced again. */
export function FormAlert({
  children,
  nonce,
  id,
}: {
  children: ReactNode
  nonce?: number
  id?: string
}) {
  return (
    <p key={nonce} id={id} role="alert" className="text-caption font-medium text-danger">
      {children}
    </p>
  )
}

const WALL_FIELDS = [
  ['from-x', 'From x'],
  ['from-y', 'From y'],
  ['to-x', 'To x'],
  ['to-y', 'To y'],
] as const

/** The keyboard way to draw a wall (WCAG 2.1.1): its two ends, in metres. */
export function AddWallForm({ onAdded }: Props) {
  const { state, dispatch } = usePreflight()
  const form = useRef<HTMLFormElement>(null)
  const [values, setValues] = useState(['', '', '', ''])
  const [bad, setBad] = useState<number[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const fields = WALL_FIELDS.map(([name, label], i) => ({ name, label, value: values[i]! }))
  const focus = (name: string) =>
    (form.current?.elements.namedItem(name) as HTMLInputElement | null)?.focus()

  function submit(e: FormEvent) {
    e.preventDefault()
    const read = readNumbers(fields)
    setBad(read.bad)
    setProblem(null)
    if (read.bad.length > 0) {
      setProblem(summary(fields, read.bad))
      return focus(fields[read.bad[0]!]!.name)
    }
    const [a, b] = [read.numbers.slice(0, 2) as Point, read.numbers.slice(2) as Point]
    const wrong = validateNewWall(state.scene, a, b)
    if (wrong) {
      setProblem(wrong)
      return focus(fields[0]!.name)
    }
    dispatch(actions.addWall(a, b, wallThickness(state.scene, a, b)))
    setValues(['', '', '', ''])
    onAdded(`Wall added, ${Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(2)} m`)
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4">
        {fields.map((f, i) => (
          <CoordField
            key={f.name}
            {...f}
            bad={bad.includes(i)}
            onChange={(v) => setValues(values.map((old, j) => (j === i ? v : old)))}
          />
        ))}
      </div>
      {problem && <FormAlert>{problem}</FormAlert>}
      <Button type="submit" variant="secondary" className="self-start">
        Add wall
      </Button>
    </form>
  )
}

/** The closed loops of walls that have no room yet, each with a button that makes it one. */
export function AddRoomList({ onAdded }: Props) {
  const { state, dispatch } = usePreflight()
  const spaces = offeredSpaces(state.scene)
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

/** The closed spaces a room can be made of: the backend refuses the tiny ones and the 101st. */
export const offeredSpaces = (scene: Scene) =>
  enclosedSpaces(scene).filter((polygon) => validateNewRoom(scene, polygon) === null)

const MIN_CORNERS = 3
const blankCorner = () => ['', '']

/** The keyboard way to trace a room (WCAG 2.1.1): its corners one by one, in metres. */
export function AddRoomByCorners({ onAdded }: Props) {
  const { state, dispatch } = usePreflight()
  const form = useRef<HTMLFormElement>(null)
  const [corners, setCorners] = useState(() => Array.from({ length: MIN_CORNERS }, blankCorner))
  const [bad, setBad] = useState<number[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const fields = corners.flatMap(([x, y], i) => [
    { name: `x${i}`, label: `Corner ${i + 1} x`, value: x! },
    { name: `y${i}`, label: `Corner ${i + 1} y`, value: y! },
  ])
  const focus = (name: string) =>
    (form.current?.elements.namedItem(name) as HTMLInputElement | null)?.focus()
  const set = (i: number, axis: 0 | 1, v: string) =>
    setCorners(corners.map((c, j) => (j === i ? c.map((old, k) => (k === axis ? v : old)) : c)))

  function submit(e: FormEvent) {
    e.preventDefault()
    const read = readNumbers(fields)
    setBad(read.bad)
    setProblem(null)
    if (read.bad.length > 0) {
      setProblem(summary(fields, read.bad))
      return focus(fields[read.bad[0]!]!.name)
    }
    const polygon = corners.map((_, i) => [read.numbers[2 * i]!, read.numbers[2 * i + 1]!] as Point)
    const wrong = validateNewRoom(state.scene, polygon)
    if (wrong) {
      setProblem(wrong)
      return focus('x0')
    }
    dispatch(actions.addRoom(polygon))
    setCorners(Array.from({ length: MIN_CORNERS }, blankCorner))
    onAdded(`Room added, ${polygonArea(polygon).toFixed(1)} m²`)
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="mt-4 flex flex-col gap-4">
      <p className="text-label font-medium text-fg">Or trace it by its corners</p>
      {corners.map((_, i) => (
        <div key={i} className="grid grid-cols-2 items-end gap-4">
          {[0, 1].map((axis) => {
            const f = fields[2 * i + axis]!
            return (
              <CoordField
                key={f.name}
                {...f}
                bad={bad.includes(2 * i + axis)}
                onChange={(v) => set(i, axis as 0 | 1, v)}
              />
            )
          })}
          <Button
            variant="secondary"
            disabled={corners.length <= MIN_CORNERS}
            className="col-span-2 justify-self-start"
            onClick={() => setCorners(corners.filter((_, j) => j !== i))}
          >
            {`Remove corner ${i + 1}`}
          </Button>
        </div>
      ))}
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => setCorners([...corners, blankCorner()])}
      >
        Add corner
      </Button>
      {problem && <FormAlert>{problem}</FormAlert>}
      <Button type="submit" variant="secondary" className="self-start">
        Add room from corners
      </Button>
    </form>
  )
}
