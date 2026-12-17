import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { scaleSummary } from '../../lib/preflight/inspector-data'
import { scaleFromArea, scaleFromReference, type ScaleResult } from '../../lib/preflight/scale'
import { polygonArea } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { CoordField, FormAlert, readNumbers, summary } from './InspectorAdd'
import { Row } from './InspectorRows'

type Props = {
  declaredAreaM2: number | undefined
  /** The segment traced on the plan, if that is where the person comes from. */
  initial: { aPx: Point; bPx: Point } | null
  /** Called with the text to announce once the scale is set. */
  onApplied: (text: string) => void
  /** Asked to leave the form and trace the segment on the plan. */
  onTrace: () => void
}

const TABS = [
  { id: 'length', label: 'From a known length' },
  { id: 'area', label: 'From area' },
] as const
type TabId = (typeof TABS)[number]['id']

const NEEDS_ROOM = 'Trace at least one room first: the scale is worked out from their area'
const FIELDS = [
  ['ax', 'Point A x'],
  ['ay', 'Point A y'],
  ['bx', 'Point B x'],
  ['by', 'Point B y'],
] as const
const LENGTH = 'length'
const FOOTER = 'flex shrink-0 gap-2 border-t border-line bg-surface px-card pt-3 pb-card'
const BODY = 'min-h-0 flex-1 overflow-y-auto px-card pb-4'

/** Sets the scale from a length the person knows or from the declared area (gate §5). */
export function CalibrationDialog({ declaredAreaM2, initial, onApplied, onTrace }: Props) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const base = useId()
  const hasRooms = scene.levels[0]!.rooms.length > 0
  const [tab, setTab] = useState<TabId>('length')
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const idOf = (id: TabId, part: 'tab' | 'panel') => `${base}-${part}-${id}`

  function apply(result: Extract<ScaleResult, { ok: true }>) {
    const before = scene.plan!.calibration.metersPerPx
    const after = result.scene.plan!.calibration
    dispatch({ type: 'setCalibration', calibration: after })
    const rescaled = Math.abs(after.metersPerPx - before) > 1e-12
    const text = scaleSummary(result.scene).text.replace(' · ', ', ')
    onApplied(`Scale set: ${text}.${rescaled ? ' Walls, openings and rooms were rescaled.' : ''}`)
  }

  const choose = (id: TabId) => (id === 'area' && !hasRooms ? undefined : setTab(id))
  function onKeyDown(e: KeyboardEvent) {
    const at = TABS.findIndex((t) => t.id === tab)
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = TABS[(to + TABS.length) % TABS.length]!
    tabs.current[TABS.indexOf(next)]?.focus()
    choose(next.id)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h2 className="shrink-0 px-card text-title-lg font-semibold text-fg">Set the scale</h2>
      <div
        role="tablist"
        aria-label="How to set the scale"
        onKeyDown={onKeyDown}
        className="flex shrink-0 flex-wrap gap-2 px-card py-3"
      >
        {TABS.map((t, i) => {
          const blocked = t.id === 'area' && !hasRooms
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabs.current[i] = el
              }}
              id={idOf(t.id, 'tab')}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={idOf(t.id, 'panel')}
              aria-disabled={blocked || undefined}
              aria-describedby={blocked ? `${base}-needs-room` : undefined}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => choose(t.id)}
              className={`min-h-10 cursor-pointer rounded-pill px-4 text-label font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-(--opacity-disabled) ${tab === t.id ? 'bg-action text-fg-on-action' : 'bg-control text-fg'}`}
            >
              {t.label}
            </button>
          )
        })}
      </div>
      <span id={`${base}-needs-room`} className="sr-only">
        {NEEDS_ROOM}
      </span>
      {TABS.map((t) => (
        <div
          key={t.id}
          id={idOf(t.id, 'panel')}
          role="tabpanel"
          aria-labelledby={idOf(t.id, 'tab')}
          hidden={tab !== t.id}
          className="flex min-h-0 flex-1 flex-col"
        >
          {t.id === 'length' ? (
            <LengthPanel initial={initial} onApply={apply} onTrace={onTrace} />
          ) : (
            <AreaPanel declaredAreaM2={declaredAreaM2} onApply={apply} />
          )}
        </div>
      ))}
    </div>
  )
}

type Apply = (result: Extract<ScaleResult, { ok: true }>) => void
const show = (n: number | undefined) => (n === undefined ? '' : String(Math.round(n * 100) / 100))

function LengthPanel({
  initial,
  onApply,
  onTrace,
}: {
  initial: Props['initial']
  onApply: Apply
  onTrace: () => void
}) {
  const { state } = usePreflight()
  const form = useRef<HTMLFormElement>(null)
  const [values, setValues] = useState(() => [
    show(initial?.aPx[0]),
    show(initial?.aPx[1]),
    show(initial?.bPx[0]),
    show(initial?.bPx[1]),
    '',
  ])
  const [bad, setBad] = useState<number[]>([])
  const [problem, setProblem] = useState<{ text: string; nonce: number } | null>(null)
  const fields = [...FIELDS, [LENGTH, 'Length']].map(([name, label], i) => ({
    name: name!,
    label: label!,
    value: values[i]!,
  }))
  const focus = (name: string) =>
    (form.current?.elements.namedItem(name) as HTMLInputElement | null)?.focus()
  const fail = (text: string, culprits: number[]) => {
    setBad(culprits)
    setProblem({ text, nonce: (problem?.nonce ?? 0) + 1 })
    focus(fields[culprits[0] ?? fields.length - 1]!.name)
  }
  // the tool hands over a segment: the length is what is left to type
  useEffect(() => {
    if (initial) queueMicrotask(() => focus(LENGTH))
  }, [initial])

  function submit(e: FormEvent) {
    e.preventDefault()
    const read = readNumbers(fields)
    if (read.bad.length > 0) return fail(summary(fields, read.bad), read.bad)
    const [ax, ay, bx, by, lengthM] = read.numbers as [number, number, number, number, number]
    const result = scaleFromReference(state.scene, { aPx: [ax, ay], bPx: [bx, by], lengthM })
    if (!result.ok) {
      const onSegment = /segment|ends/.test(result.message)
      return fail(result.message, onSegment ? [0, 1, 2, 3] : [4])
    }
    onApply(result)
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className={`${BODY} flex flex-col gap-4`}>
        <p className="text-body text-fg-muted">
          Pick two points on a dimension you know (a measured wall, a door) and type how long it is.
          The ends are in pixels of the plan image.
        </p>
        <Button variant="secondary" className="self-start" onClick={onTrace}>
          Trace it on the plan
        </Button>
        <div className="grid grid-cols-2 gap-4">
          {fields.slice(0, 4).map((f, i) => (
            <CoordField
              key={f.name}
              {...f}
              unit="px"
              bad={bad.includes(i)}
              onChange={(v) => setValues(values.map((old, j) => (j === i ? v : old)))}
            />
          ))}
        </div>
        <CoordField
          {...fields[4]!}
          bad={bad.includes(4)}
          onChange={(v) => setValues(values.map((old, j) => (j === 4 ? v : old)))}
        />
        {problem && <FormAlert nonce={problem.nonce}>{problem.text}</FormAlert>}
      </div>
      <div className={FOOTER}>
        <Button type="submit">Use this scale</Button>
      </div>
    </form>
  )
}

function AreaPanel({
  declaredAreaM2,
  onApply,
}: {
  declaredAreaM2: number | undefined
  onApply: Apply
}) {
  const { state } = usePreflight()
  const { scene } = state
  const kind = scene.plan?.calibration.areaKind ?? 'useful'
  const traced = scene.levels[0]!.rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0)
  const proposal = declaredAreaM2 === undefined ? null : scaleFromArea(scene, declaredAreaM2, kind)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={BODY}>
        <p className="mb-2 text-body text-fg-muted">
          A proposal: the rooms you traced are made to add up to the area you declared.
        </p>
        {declaredAreaM2 === undefined ? (
          <p className="text-body text-fg">
            No area was declared for this project, so there is nothing to compare with.
          </p>
        ) : (
          <>
            <Row
              label="Declared area"
              value={`${declaredAreaM2} m² (${kind === 'built' ? 'built' : 'usable'})`}
            />
            <Row label="Your rooms add up to" value={`${traced.toFixed(1)} m²`} />
            {proposal?.ok ? (
              <Row label="New scale" value={scaleSummary(proposal.scene).text} />
            ) : (
              <p className="pt-3 text-body text-fg">{proposal?.message}</p>
            )}
          </>
        )}
      </div>
      {proposal?.ok && (
        <div className={FOOTER}>
          <Button onClick={() => onApply(proposal)}>Use this scale</Button>
        </div>
      )}
    </div>
  )
}
