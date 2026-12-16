import { useEffect, useRef } from 'react'
import { usePreflight } from '../../lib/preflight/context'
import { reviewItems } from '../../lib/preflight/approval'
import {
  areaSummary,
  describePath,
  describeSelection,
  locate,
  photosSummary,
  scaleSummary,
  wallHeightText,
  type Selection,
} from '../../lib/preflight/inspector-data'
import { itemKey, planItems } from '../../lib/preflight/plan-items'
import { polygonArea } from '../../lib/scene/geometry'
import type { Point } from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { Eyebrow } from '../ui/Eyebrow'
import { ExpandableRow, Row } from './InspectorRows'

type Props = {
  /** The m² the person declared for the project; the rooms are compared against it. */
  declaredAreaM2?: number | undefined
  /** Asked to bring a point (metres) into view on the canvas. */
  onCenter?: ((point: Point, name: string) => void) | undefined
}

const LINK = 'cursor-pointer rounded-control px-2 py-1 text-label font-medium text-fg underline'
const typeName = (type: string) =>
  (type.charAt(0).toUpperCase() + type.slice(1)).replaceAll('_', ' ')

/** Read-only for now: nothing here changes the scene. */
export function Inspector({ declaredAreaM2, onCenter }: Props) {
  const { state, dispatch } = usePreflight()
  const { scene, selection } = state
  const heading = useRef<HTMLHeadingElement>(null)
  // The inspector's own buttons replace the list under the pointer: take the focus to the new
  // heading. A selection made on the canvas leaves the focus where it is.
  const takeFocus = useRef(false)
  useEffect(() => {
    if (!takeFocus.current) return
    takeFocus.current = false
    heading.current?.focus()
  }, [selection])
  const pick = (next: Selection) => {
    takeFocus.current = true
    dispatch({ type: 'select', selection: next })
  }

  const details = describeSelection(scene, selection)
  return (
    <section
      aria-label="Inspector"
      className="max-h-inspector overflow-y-auto rounded-card-lg bg-surface p-card shadow-card"
    >
      <Eyebrow>Edit your space</Eyebrow>
      <h2
        ref={heading}
        tabIndex={-1}
        className="mt-1 mb-4 text-title-lg font-semibold text-fg outline-none"
      >
        {details?.title ?? 'Scene'}
      </h2>
      {details ? (
        <>
          <div className="border-t border-line">
            {details.rows.map(([label, value]) => (
              <Row key={label} label={label} value={value} />
            ))}
          </div>
          <Button variant="secondary" className="mt-4" onClick={() => pick(null)}>
            Back to scene
          </Button>
        </>
      ) : (
        <SceneRows declaredAreaM2={declaredAreaM2} onCenter={onCenter} pick={pick} />
      )}
    </section>
  )
}

function SceneRows({
  declaredAreaM2,
  onCenter,
  pick,
}: Props & { pick: (selection: Selection) => void }) {
  const { state } = usePreflight()
  const { scene } = state
  const scale = scaleSummary(scene)
  const area = areaSummary(scene, declaredAreaM2)
  const photos = photosSummary(scene)
  const rooms = scene.levels[0]!.rooms
  const review = reviewItems(scene).map(({ path }) => ({
    path,
    name: describePath(scene, path),
    place: locate(scene, path),
  }))
  const show = (path: string) => {
    const place = locate(scene, path)
    if (!place) return
    pick(place.selection)
    if (place.point) onCenter?.(place.point, describePath(scene, path))
  }

  return (
    <div className="border-t border-line">
      <Row
        label="Scale"
        value={scale.text}
        warn={!scale.set}
        note={scale.set ? undefined : 'Drawn at a default scale until you set it.'}
      />
      <Row label="Floor area" value={area.text} warn={area.warn} />
      <Row label="Wall height" value={wallHeightText(scene)} />
      <ExpandableRow label="Rooms" value={rooms.length}>
        <ul className="flex flex-col gap-2 text-body text-fg">
          {rooms.map((r) => (
            <li
              key={r.id}
            >{`${r.name || '(no name)'} · ${typeName(r.type)} · ${polygonArea(r.polygon).toFixed(1)} m²`}</li>
          ))}
        </ul>
      </ExpandableRow>
      <Row label="Photos" value={`${photos.assigned} / ${photos.total} assigned`} />
      <ExpandableRow label="To review" value={review.length}>
        {review.length === 0 ? (
          <p className="text-body text-fg-muted">Nothing to review.</p>
        ) : (
          <ul aria-label="To review" className="flex flex-col gap-2 text-body text-fg">
            {review.map(({ path, name, place }) => (
              <li key={path} className="flex items-center justify-between gap-2">
                <span>{name}</span>
                {place && (
                  <button
                    type="button"
                    aria-label={`Show ${name}`}
                    onClick={() => show(path)}
                    className={LINK}
                  >
                    Show
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </ExpandableRow>
      <ExpandableRow label="All elements" value={planItems(scene).length}>
        <ul aria-label="All elements" className="flex flex-col items-start gap-1">
          {planItems(scene).map((item) => (
            <li key={itemKey(item)}>
              {item.kind === 'photo' || item.kind === 'start' ? (
                <span className="px-2 py-1 text-label text-fg-muted">{item.label}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => pick({ kind: item.kind, id: item.id })}
                  className={LINK}
                >
                  {item.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      </ExpandableRow>
      <div className="pt-4">
        <Eyebrow>Materials</Eyebrow>
        <ul aria-label="Materials" className="mt-3 flex flex-wrap gap-2">
          {scene.materials.map((m) => (
            <li
              key={m.id}
              className="inline-flex h-9 items-center gap-2 rounded-pill bg-control px-4 text-label font-medium text-fg"
            >
              <span
                aria-hidden="true"
                data-swatch=""
                className="size-3.5 rounded-pill border border-field-border"
                style={{ backgroundColor: m.colorHex }}
              />
              <span>{m.name}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
