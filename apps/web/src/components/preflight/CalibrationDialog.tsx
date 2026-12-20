import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { usePreflight } from '../../lib/preflight/context'
import { scaleSummary } from '../../lib/preflight/inspector-data'
import { scaleFromArea, scaleFromReference, type ScaleResult } from '../../lib/preflight/scale'
import { mToPx, polygonArea } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { SelectField } from './InspectorFields'
import { CoordField, FormAlert, readNumbers, summary } from './InspectorAdd'
import { Row } from './InspectorRows'

type Props = {
  declaredAreaM2: number | undefined
  /** The segment traced on the plan, if that is where the person comes from. */
  initial: { aPx: Point; bPx: Point } | null
  /** Called with the text to announce once the scale is set. */
  onApplied: (text: string) => void
  /** Asked to leave the form and trace the segment on the plan. */
  /** Absent where nothing is traced (a phone): the length is typed. */
  onTrace?: (() => void) | undefined
}

/** The id of the heading that names the dialog (the drawer points `aria-labelledby` at it). */
export const SCALE_TITLE_ID = 'preflight-scale-title'

const TABS = [
  { id: 'length', label: 'From a known length' },
  { id: 'area', label: 'From area' },
] as const
type TabId = (typeof TABS)[number]['id']

const NEEDS_ROOM = 'Trace at least one room first: the scale is worked out from their area'
const SEGMENT_FIELDS = [
  ['ax', 'Point A x'],
  ['ay', 'Point A y'],
  ['bx', 'Point B x'],
  ['by', 'Point B y'],
] as const
const LENGTH_INDEX = 4
const NO_WALL = ''
const FOOTER = 'flex shrink-0 gap-2 border-t border-line bg-surface px-card pt-3 pb-card'
const BODY = 'min-h-0 flex-1 overflow-y-auto px-card pb-4'

/** Sets the scale from a length the person knows or from the declared area (gate §5). */
export function CalibrationDialog({ declaredAreaM2, initial, onApplied, onTrace }: Props) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const base = useId()
  const hasRooms = scene.levels[0]!.rooms.length > 0
  const [tab, setTab] = useState<TabId>('length')
  const [said, setSaid] = useState(0) // a press on the tab that is not available says why, again
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const idOf = (id: TabId, part: 'tab' | 'panel') => `${base}-${part}-${id}`

  function apply(result: Extract<ScaleResult, { ok: true }>) {
    const before = scene.plan!.calibration.metersPerPx
    const after = result.scene.plan!.calibration
    dispatch({ type: 'setCalibration', calibration: after })
    if (Math.abs(after.metersPerPx / before - 1) < 1e-9) {
      return onApplied('The scale was already that.')
    }
    const text = scaleSummary(result.scene).text.replace(' · ', ', ')
    onApplied(`Scale set: ${text}. Walls, openings and rooms were rescaled.`)
  }

  function choose(id: TabId) {
    if (id === 'area' && !hasRooms) return setSaid((n) => n + 1)
    setTab(id)
  }
  function onKeyDown(e: KeyboardEvent) {
    // from the tab that has the focus, which is not always the selected one (the area one cannot be)
    const at = tabs.current.findIndex((t) => t === document.activeElement)
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[e.key]
    if (to === undefined || at === -1) return
    e.preventDefault()
    const index = (to + TABS.length) % TABS.length
    tabs.current[index]?.focus()
    choose(TABS[index]!.id)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h2 id={SCALE_TITLE_ID} className="shrink-0 px-card text-title-lg font-semibold text-fg">
        Set the scale
      </h2>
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
      {!hasRooms && (
        <p id={`${base}-needs-room`} className="shrink-0 px-card pb-2 text-caption text-fg-muted">
          {NEEDS_ROOM}
        </p>
      )}
      <div role="status" className="sr-only">
        {said > 0 && <span key={said}>{NEEDS_ROOM}</span>}
      </div>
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
  onTrace?: (() => void) | undefined
}) {
  const { state } = usePreflight()
  const { scene, selection } = state
  const walls = scene.levels[0]!.walls
  const form = useRef<HTMLFormElement>(null)
  const errorId = useId()
  // the ends of a wall of the plan, in pixels of the image: what the segment would be
  const wallEnds = (index: number) => {
    const wall = walls[index]!
    const cal = scene.plan!.calibration
    return [...mToPx(wall.a, cal), ...mToPx(wall.b, cal)].map(show)
  }
  const selectedWall =
    selection?.kind === 'wall' ? walls.findIndex((w) => w.id === selection.id) : -1
  const [wall, setWall] = useState(() =>
    initial === null && selectedWall !== -1 ? String(selectedWall) : NO_WALL,
  )
  const [values, setValues] = useState(() => [
    ...(initial
      ? [...initial.aPx, ...initial.bPx].map(show)
      : selectedWall !== -1
        ? wallEnds(selectedWall)
        : ['', '', '', '']),
    '',
  ])
  const [advanced, setAdvanced] = useState(initial !== null)
  const [bad, setBad] = useState<number[]>([])
  const [problem, setProblem] = useState<{ text: string; nonce: number } | null>(null)
  const fields = [...SEGMENT_FIELDS, ['length', 'Length']].map(([name, label], i) => ({
    name: name!,
    label: label!,
    value: values[i]!,
  }))
  const focus = (name: string) =>
    (form.current?.elements.namedItem(name) as HTMLInputElement | null)?.focus()
  const fail = (text: string, culprits: number[], target?: string) => {
    setBad(culprits)
    setProblem({ text, nonce: (problem?.nonce ?? 0) + 1 })
    const first = culprits[0] ?? LENGTH_INDEX
    // the ends are in the folded part: open it so there is a field to take the focus
    if (target === undefined && first < LENGTH_INDEX) flushSync(() => setAdvanced(true))
    focus(target ?? fields[first]!.name)
  }
  const edit = (i: number, v: string) => {
    setValues((old) => old.map((x, j) => (j === i ? v : x)))
    setBad((old) => old.filter((j) => j !== i)) // what is being fixed is no longer flagged
    if (i < LENGTH_INDEX) setWall(NO_WALL)
  }
  function chooseWall(value: string) {
    setWall(value)
    if (value === NO_WALL) return
    setBad([])
    setValues((old) => [...wallEnds(Number(value)), old[LENGTH_INDEX]!])
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (values.slice(0, 4).every((v) => v.trim() === '')) {
      return walls.length > 0
        ? fail('Choose a wall of the plan, or enter the ends of the segment', [], 'wall')
        : fail('Enter the ends of the segment in pixels', [0, 1, 2, 3])
    }
    const read = readNumbers(fields)
    if (read.bad.length > 0) return fail(summary(fields, read.bad), read.bad)
    const [ax, ay, bx, by, lengthM] = read.numbers as [number, number, number, number, number]
    const result = scaleFromReference(scene, { aPx: [ax, ay], bPx: [bx, by], lengthM })
    if (!result.ok) {
      return fail(result.message, result.culprit === 'segment' ? [0, 1, 2, 3] : [LENGTH_INDEX])
    }
    onApply(result)
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className={`${BODY} flex flex-col gap-4`}>
        <p className="text-body text-fg-muted">
          Pick a wall of the plan and type how long it really is.
          {onTrace && ' Or trace a length you know on the plan.'}
        </p>
        {walls.length > 0 && (
          <SelectField
            label="Wall of the plan"
            name="wall"
            value={wall}
            options={[
              [NO_WALL, 'Choose a wall'],
              ...walls.map((w, i): [string, string] => [
                String(i),
                `Wall ${i + 1}, ${Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]).toFixed(2)} m now`,
              ]),
            ]}
            onChange={chooseWall}
          />
        )}
        <CoordField
          {...fields[LENGTH_INDEX]!}
          required
          bad={bad.includes(LENGTH_INDEX)}
          {...(bad.includes(LENGTH_INDEX) ? { errorId } : {})}
          autoFocus={initial !== null} // the tool handed over a segment: only the length is left
          onChange={(v) => edit(LENGTH_INDEX, v)}
        />
        {onTrace && (
          <Button variant="secondary" className="self-start" onClick={onTrace}>
            Trace it on the plan
          </Button>
        )}
        <details
          open={advanced}
          onToggle={(e) => setAdvanced(e.currentTarget.open)}
          className="text-body text-fg"
        >
          <summary className="min-h-10 cursor-pointer py-2 font-medium">
            Enter the ends in pixels
          </summary>
          <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
            {fields.slice(0, LENGTH_INDEX).map((f, i) => (
              <CoordField
                key={f.name}
                {...f}
                unit="px"
                bad={bad.includes(i)}
                {...(bad.includes(i) ? { errorId } : {})}
                onChange={(v) => edit(i, v)}
              />
            ))}
          </div>
        </details>
        {problem && (
          <FormAlert id={errorId} nonce={problem.nonce}>
            {problem.text}
          </FormAlert>
        )}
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
  const traced = useMemo(
    () => scene.levels[0]!.rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0),
    [scene],
  )
  // this panel is mounted while hidden: it must not redo the sums on every render of the dialog
  const proposal = useMemo(
    () => (declaredAreaM2 === undefined ? null : scaleFromArea(scene, declaredAreaM2, kind)),
    [scene, declaredAreaM2, kind],
  )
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
