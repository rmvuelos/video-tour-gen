import { useEffect, useRef } from 'react'
import type { ThumbUrl } from '../../lib/preflight/thumb-url'
import { usePreflight } from '../../lib/preflight/context'
import { reviewItems } from '../../lib/preflight/approval'
import {
  areaSummary,
  describePath,
  describeSelection,
  locate,
  photosSummary,
  scaleSummary,
  type Selection,
} from '../../lib/preflight/inspector-data'
import { validateLevelHeight } from '../../lib/preflight/limits'
import { removal } from '../../lib/preflight/nudge'
import { itemKey, planItems } from '../../lib/preflight/plan-items'
import { polygonArea } from '../../lib/scene/geometry'
import { roomDisplayName, roomTypeLabel } from '../../lib/scene/room-name'
import type { Point } from '../../lib/scene/schema'
import { Button } from '../ui/Button'
import { Eyebrow } from '../ui/Eyebrow'
import { NumberField } from './InspectorFields'
import { AddRoomByCorners, AddRoomList, AddWallForm, offeredSpaces } from './InspectorAdd'
import { PhotosList } from './InspectorPhotos'
import { ReviewList } from './InspectorReview'
import { ExpandableRow, Row } from './InspectorRows'
import { SelectionFields } from './SelectionFields'

type Props = {
  /** The m² the person declared for the project; the rooms are compared against it. */
  declaredAreaM2?: number | undefined
  /** Asked to bring a point (metres) into view on the canvas. */
  onCenter?: ((point: Point, name: string) => void) | undefined
  /** Told to the role=status region of the editor. */
  onAnnounce?: ((text: string) => void) | undefined
  /** Asked to open the scale dialog; gets the button, to give the focus back to it. */
  onOpenScale?: ((opener: HTMLElement) => void) | undefined
  /** Thumbnail (a derivative, never the original) of each photo, by file id. */
  photoThumbs?: Record<string, ThumbUrl> | undefined
}

const LINK = 'cursor-pointer rounded-control px-2 py-1 text-label font-medium text-fg underline'
const typeName = roomTypeLabel

const EDITABLE = new Set(['wall', 'opening', 'room', 'start'])
// the rows that stay as text when the fields are inputs
const TEXT_ROWS = new Set(['Area', 'Eye height', 'Source'])

/** The scene, or the selected element with its fields. */
export function Inspector({
  declaredAreaM2,
  onCenter,
  onAnnounce,
  onOpenScale,
  photoThumbs,
}: Props) {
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

  const remove = () => {
    const removed = removal(scene, selection)
    if (!removed) return
    takeFocus.current = true
    dispatch(removed.action)
    onAnnounce?.(removed.message)
  }

  // the new element is selected: the form is gone, so the heading takes the focus
  const added = (text: string) => {
    takeFocus.current = true
    onAnnounce?.(text)
  }

  // what the model read with doubt on the selected element: Confirm settles all of it in one step
  const pending = reviewItems(scene)
    .map(({ path }) => ({ path, place: locate(scene, path)?.selection }))
    .filter(({ place }) => place?.kind === selection?.kind && place?.id === selection?.id)
    .map(({ path }) => path)
  const details = describeSelection(scene, selection)
  const confirmSelected = () => {
    dispatch({ type: 'confirmAll', paths: pending })
    onAnnounce?.(`Confirmed: ${details?.title}.`)
    heading.current?.focus() // the button is about to go: the heading is where the person is
  }
  const editable = selection !== null && EDITABLE.has(selection.kind)
  return (
    <section
      aria-label="Inspector"
      className="flex max-h-inspector min-h-0 flex-col rounded-card-lg bg-surface p-card shadow-card"
    >
      <Eyebrow>Edit your space</Eyebrow>
      <h2
        ref={heading}
        tabIndex={-1}
        className="mt-1 mb-4 shrink-0 text-title-lg font-semibold text-fg outline-none"
      >
        {details?.title ?? 'Scene'}
      </h2>
      {details ? (
        <>
          <div
            data-inspector-fields=""
            className="min-h-0 flex-1 overflow-y-auto border-t border-line"
          >
            {editable && (
              <SelectionFields kind={selection.kind} id={selection.id} onAdded={added} />
            )}
            {details.rows
              .filter(([label]) => !editable || TEXT_ROWS.has(label))
              .map(([label, value]) => (
                <Row key={label} label={label} value={value} />
              ))}
          </div>
          <div
            data-inspector-footer=""
            className="flex shrink-0 flex-wrap gap-2 border-t border-line bg-surface pt-3"
          >
            {pending.length > 0 && (
              <Button
                variant="secondary"
                aria-label={`Confirm ${details?.title}`}
                onClick={confirmSelected}
              >
                Confirm
              </Button>
            )}
            <Button variant="secondary" onClick={() => pick(null)}>
              Back to scene
            </Button>
            {removal(scene, selection) && (
              <Button variant="danger" onClick={remove}>
                Delete
              </Button>
            )}
          </div>
        </>
      ) : (
        <SceneRows
          declaredAreaM2={declaredAreaM2}
          onCenter={onCenter}
          onOpenScale={onOpenScale}
          onAnnounce={onAnnounce}
          photoThumbs={photoThumbs}
          pick={pick}
          onAdded={added}
        />
      )}
    </section>
  )
}

function SceneRows({
  declaredAreaM2,
  onCenter,
  onAnnounce,
  onOpenScale,
  photoThumbs,
  pick,
  onAdded,
}: Props & { pick: (selection: Selection) => void; onAdded: (text: string) => void }) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const scale = scaleSummary(scene)
  const area = areaSummary(scene, declaredAreaM2)
  const photos = photosSummary(scene)
  const rooms = scene.levels[0]!.rooms
  const show = (path: string) => {
    const place = locate(scene, path)
    if (!place) return
    pick(place.selection)
    if (place.point) onCenter?.(place.point, describePath(scene, path))
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-line">
      <Row
        label="Scale"
        value={
          scene.plan ? (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`Scale, ${scale.text}`}
              onClick={(e) => onOpenScale?.(e.currentTarget)}
              className="min-h-10 cursor-pointer rounded-control px-2 font-semibold underline"
            >
              {scale.text}
            </button>
          ) : (
            scale.text
          )
        }
        warn={!scale.set}
        note={scale.set ? undefined : 'Drawn at a default scale until you set it.'}
      />
      <Row label="Floor area" value={area.text} warn={area.warn} />
      <div
        data-row=""
        className="flex items-center justify-between gap-2 border-b border-line py-3"
      >
        <span className="text-body text-fg">Tour start</span>
        <Button variant="secondary" onClick={() => pick({ kind: 'start', id: 'start' })}>
          Edit tour start
        </Button>
      </div>
      <div data-row="" className="border-b border-line py-3">
        <NumberField
          label="Wall height"
          value={scene.levels[0]!.heightM}
          validate={(n) => validateLevelHeight(scene, n)}
          onCommit={(heightM) => dispatch({ type: 'setLevelHeight', heightM })}
        />
      </div>
      <ExpandableRow label="Rooms" value={rooms.length}>
        <ul className="flex flex-col gap-2 text-body text-fg">
          {rooms.map((r, i) => (
            <li key={r.id}>
              {[
                roomDisplayName(rooms, i),
                // an unnamed room is already called by its type
                r.name === '' && r.type !== 'other' ? null : typeName(r.type),
                `${polygonArea(r.polygon).toFixed(1)} m²`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
      </ExpandableRow>
      <ExpandableRow label="Photos" value={`${photos.assigned} / ${photos.total} assigned`}>
        <PhotosList thumbs={photoThumbs} onAnnounce={onAnnounce} />
      </ExpandableRow>
      <ExpandableRow label="To review" value={reviewItems(scene).length}>
        <ReviewList onShow={show} onAnnounce={onAnnounce} />
      </ExpandableRow>
      <ExpandableRow label="All elements" value={planItems(scene).length}>
        <ul aria-label="All elements" className="flex flex-col items-start gap-1">
          {planItems(scene).map((item) => (
            <li key={itemKey(item)}>
              {item.kind === 'photo' ? (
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
      <ExpandableRow label="Add wall" value="">
        <AddWallForm onAdded={onAdded} />
      </ExpandableRow>
      <ExpandableRow label="Add room" value={offeredSpaces(scene).length}>
        <AddRoomList onAdded={onAdded} />
        <AddRoomByCorners onAdded={onAdded} />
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
