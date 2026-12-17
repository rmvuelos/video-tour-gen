import { useEffect, useRef } from 'react'
import { reviewItems } from '../../lib/preflight/approval'
import { usePreflight } from '../../lib/preflight/context'
import { editorReducer } from '../../lib/preflight/editor'
import { describePath, locate } from '../../lib/preflight/inspector-data'
import { Button } from '../ui/Button'

type Props = {
  /** Asked to select what a path is about and bring it into view. */
  onShow: (path: string) => void
  onAnnounce: ((text: string) => void) | undefined
}

const itemsLeft = (n: number) =>
  n === 0 ? 'Nothing left to review.' : `${n} ${n === 1 ? 'item' : 'items'} left to review.`

/** What the model read with doubt, each with Confirm (the datum becomes the user's, D-30) and Show. */
export function ReviewList({ onShow, onAnnounce }: Props) {
  const { state, dispatch } = usePreflight()
  const { scene } = state
  const items = reviewItems(scene).map(({ path }) => ({
    path,
    name: describePath(scene, path),
    place: locate(scene, path),
  }))
  const box = useRef<HTMLDivElement>(null)
  // the row that takes the place of the confirmed one gets the focus, once the list has changed
  const focusAfter = useRef<number | null>(null)
  useEffect(() => {
    if (focusAfter.current === null) return
    const index = focusAfter.current
    focusAfter.current = null
    const buttons = box.current?.querySelectorAll<HTMLElement>('[data-confirm]') ?? []
    const next = buttons[Math.min(index, buttons.length - 1)]
    // an empty list has no row: the heading of the section is the next best place
    ;(next ?? box.current?.closest('details')?.querySelector('summary'))?.focus()
  }, [scene])

  function confirm(index: number) {
    const { path, name } = items[index]!
    const action = { type: 'confirm', path } as const
    // a confirmation that changes nothing renders nothing: it must not leave the focus armed
    focusAfter.current = editorReducer(state, action).scene === scene ? null : index
    dispatch(action)
    onAnnounce?.(`Confirmed: ${name}. ${itemsLeft(items.length - 1)}`)
  }

  return (
    <div ref={box}>
      {items.length === 0 ? (
        <p className="text-body text-fg-muted">Nothing to review.</p>
      ) : (
        <ul aria-label="To review" className="flex flex-col gap-2 text-body text-fg">
          {items.map(({ path, name, place }, i) => (
            <li key={path} className="flex flex-col items-start gap-2">
              <span>{name}</span>
              <span className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  data-confirm=""
                  aria-label={`Confirm ${name}`}
                  onClick={() => confirm(i)}
                >
                  Confirm
                </Button>
                {place && (
                  <Button
                    variant="secondary"
                    aria-label={`Show ${name}`}
                    onClick={() => onShow(path)}
                  >
                    Show
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
