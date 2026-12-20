import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { reviewItems } from '../../lib/preflight/approval'
import type { ThumbUrl } from '../../lib/preflight/thumb-url'
import { usePreflight } from '../../lib/preflight/context'
import { photosSummary } from '../../lib/preflight/inspector-data'
import { TOOLS, type Tool } from '../../lib/preflight/tools'

import type { Point } from '../../lib/scene/schema'
import { useElementWidth } from '../../lib/use-element-width'
import { useMinWidth } from '../../lib/use-min-width'
import { Button } from '../ui/Button'
import { Drawer } from '../ui/Drawer'
import { CalibrationDialog, SCALE_TITLE_ID } from './CalibrationDialog'
import { Inspector } from './Inspector'
import { PlanCanvas } from './PlanCanvas'
import { ChipRow, PhotosChip, ReviewChip, ToolBar, ViewToggle, type ViewMode } from './PlanOverlays'

// the narrowest editor that keeps the inspector beside the plan; below it the plan takes the width
const SIDE_BY_SIDE_PX = 1000
const ALL_TOOLS = TOOLS.map((t) => t.tool)
const PHONE_TOOLS: readonly Tool[] = ['select', 'start']

// three and R3F load with the 3D preview only, never with the editor itself.
const SceneView = lazy(() => import('../scene/SceneView').then((m) => ({ default: m.SceneView })))

type Props = {
  planUrl: string | null
  widthPx: number
  heightPx: number
  /** The m² the person declared for the project. */
  declaredAreaM2?: number | undefined
  /** The thumbnail of each photo by file id: derivatives, never the originals. */
  photoThumbs?: Record<string, ThumbUrl> | undefined
  /** The keys (`kind:id`) of what the server rejected, ringed on the plan. */
  problems?: readonly string[] | undefined
  /** The plan image did not load. */
  onPlanError?: (() => void) | undefined
  /** A card over the plan (no draft yet, an analysis running): all else waits, out of reach. */
  idle?: ReactNode
  /** False: the card only says something (a phone, where nothing is traced) and the plan stays usable. */
  idleBlocks?: boolean
}

/**
 * The editor area of the pre-flight step (frame 02): canvas and inspector. From 1280 px they sit
 * side by side; below, the inspector opens from a Details button (D-28, gate §6).
 */
export function PreflightEditor({
  planUrl,
  widthPx,
  heightPx,
  declaredAreaM2,
  photoThumbs,
  problems,
  onPlanError,
  idle,
  idleBlocks = true,
}: Props) {
  const { state } = usePreflight()
  const blocked = idle !== undefined && idleBlocks
  const root = useRef<HTMLDivElement>(null)
  // side by side needs room for a plan worth tracing on: what the editor has, not the screen
  // (a 1280 px screen with the app's sidebar leaves it under 900 px)
  const room = useElementWidth(root)
  const wide = useMinWidth('--breakpoint-editor') && (room === null || room >= SIDE_BY_SIDE_PX)
  const sheet = useMinWidth('--breakpoint-sheet')
  const [mode, setMode] = useState<ViewMode>('plan')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [reveal, setReveal] = useState<{ point: Point; nonce: number } | null>(null)
  // the nonce makes the same text twice a new node, which a screen reader says again
  const [announcement, speak] = useState({ text: '', nonce: 0 })
  const setAnnouncement = (text: string) => speak((prev) => ({ text, nonce: prev.nonce + 1 }))
  const [pickedTool, setTool] = useState<Tool>('select')
  // on a phone nothing is traced (gate §6): reviewing, assigning, calibrating and approving stay
  const available = sheet ? ALL_TOOLS : PHONE_TOOLS
  // read-only: the tools wait, whichever was in use
  const tool = state.locked || !available.includes(pickedTool) ? 'select' : pickedTool
  const pickTool = (next: Tool) => {
    if (state.locked) return
    if (!available.includes(next)) {
      return setAnnouncement(`${TOOLS.find((t) => t.tool === next)!.label} needs a larger screen`)
    }
    setTool(next)
    setAnnouncement(`${TOOLS.find((t) => t.tool === next)!.label} tool`)
  }
  // the scale dialog, with the segment the tool traced (null when it was opened from the inspector)
  const [calibrating, setCalibrating] = useState<{
    initial: { aPx: Point; bPx: Point } | null
  } | null>(null)
  const scaleOpener = useRef<HTMLElement | null>(null)
  const detailsButton = useRef<HTMLButtonElement>(null)
  const [toCanvas, setToCanvas] = useState(0)
  const canvas = () => root.current?.querySelector<HTMLElement>('[role="application"]') ?? null

  // below the wide breakpoint the drawer is the only inspector; widening drops it, narrowing
  // does not bring it back by itself
  if (wide && drawerOpen) setDrawerOpen(false) // adjusting state while rendering, as React allows
  const open = drawerOpen && !wide

  // after the dialog is gone (its own cleanup gives the focus back first): the plan, for the two clicks
  useEffect(() => {
    if (toCanvas > 0) root.current?.querySelector<HTMLElement>('[role="application"]')?.focus()
  }, [toCanvas])

  // Show moves the focus to the element it selected on the plan, after the drawer's own cleanup
  const revealNonce = reveal?.nonce
  useEffect(() => {
    if (revealNonce === undefined) return
    root.current
      ?.querySelector<SVGElement>('[data-plan-item][aria-pressed="true"]')
      ?.focus({ preventScroll: true })
  }, [revealNonce])

  const selected = state.selection !== null
  const wasSelected = useRef(false)
  const lastScene = useRef(state.scene)
  useEffect(() => {
    // a selection that went with its element (Delete, undo) already has a better announcement
    const edited = lastScene.current !== state.scene
    lastScene.current = state.scene
    if (wasSelected.current && !selected && !edited) setAnnouncement('Selection cleared')
    wasSelected.current = selected
  }, [selected, state.scene])

  const photos = photosSummary(state.scene)
  const chips = {
    left: <ReviewChip count={reviewItems(state.scene).length} />,
    right: <PhotosChip assigned={photos.assigned} total={photos.total} />,
  }
  const inspector = (
    <Inspector
      declaredAreaM2={declaredAreaM2}
      photoThumbs={photoThumbs}
      onAnnounce={setAnnouncement}
      onOpenScale={(opener) => {
        // from inside Details, which closes: the way back is the Details button
        scaleOpener.current = open ? detailsButton.current : opener
        setDrawerOpen(false) // two modals must not pile up: the dialog takes the place of Details
        setCalibrating({ initial: null })
      }}
      onCenter={(point, name) => {
        setAnnouncement(`Centered on ${name}`)
        setReveal((prev) => ({ point, nonce: (prev?.nonce ?? 0) + 1 }))
        setDrawerOpen(false) // the drawer covers the canvas: close it to show where it went
      }}
    />
  )

  return (
    <div ref={root} tabIndex={-1} className="outline-none">
      <div role="status" className="sr-only">
        {announcement.text && <span key={announcement.nonce}>{announcement.text}</span>}
      </div>
      <div
        inert={open || calibrating !== null}
        className={wide ? 'grid grid-cols-[minmax(0,1fr)_var(--spacing-summary)] gap-card' : ''}
      >
        <div className="relative">
          {!wide && (
            <div inert={blocked} className="mb-3 flex justify-end">
              <Button
                ref={detailsButton}
                variant="secondary"
                aria-haspopup="dialog"
                aria-controls="preflight-details"
                aria-expanded={open}
                onClick={() => setDrawerOpen(true)}
              >
                Details
              </Button>
            </div>
          )}
          <div className="relative">
            <div inert={blocked}>
              <div className="pointer-events-none absolute top-6 right-6 left-6 z-10 flex flex-wrap items-start justify-between gap-3 max-sm:pointer-events-auto max-sm:static max-sm:mb-3 [&>*]:pointer-events-auto">
                {mode === 'plan' ? (
                  <ToolBar
                    tool={tool}
                    tools={available}
                    onTool={pickTool}
                    disabled={state.locked}
                  />
                ) : (
                  <span />
                )}
                <ViewToggle
                  mode={mode}
                  onChange={(next) => {
                    setMode(next)
                    setReveal(null) // consumed: coming back to the plan must not centre again
                  }}
                />
              </div>
              {!sheet && mode === 'plan' && (
                <p className="mb-3 text-label text-fg-muted">Trace walls on a larger screen</p>
              )}
              {mode === 'plan' ? (
                <PlanCanvas
                  planUrl={planUrl}
                  widthPx={widthPx}
                  heightPx={heightPx}
                  reveal={reveal}
                  chips={chips}
                  onAnnounce={setAnnouncement}
                  tool={tool}
                  onTool={pickTool}
                  problems={problems}
                  onPlanError={onPlanError}
                  onScaleLine={(aPx, bPx) => {
                    scaleOpener.current = canvas()
                    setCalibrating({ initial: { aPx, bPx } })
                  }}
                />
              ) : (
                <div className="relative min-h-canvas rounded-card-lg bg-surface pt-16 pb-24">
                  <Suspense fallback={<p className="p-6">Loading 3D view…</p>}>
                    <SceneView scene={state.scene} />
                  </Suspense>
                  <ChipRow left={chips.left} right={chips.right} />
                </div>
              )}
            </div>
            {idle && (
              <div
                className={`absolute inset-0 z-20 flex items-center justify-center p-6 max-sm:items-start max-sm:pt-36 ${blocked ? '' : 'pointer-events-none'}`}
              >
                {idle}
              </div>
            )}
          </div>
        </div>
        {wide && (blocked ? <div inert>{inspector}</div> : inspector)}
      </div>
      {open && (
        <Drawer
          id="preflight-details"
          label="Details"
          side={sheet ? 'right' : 'bottom'}
          closeLabel="Close details"
          onClose={() => setDrawerOpen(false)}
          returnFocus={detailsButton}
          fallbackFocus={root}
        >
          {inspector}
        </Drawer>
      )}
      {calibrating && (
        <Drawer
          id="preflight-scale"
          label="Set the scale"
          labelledBy={SCALE_TITLE_ID}
          side={sheet ? 'right' : 'bottom'}
          closeLabel="Close scale"
          onClose={() => setCalibrating(null)}
          returnFocus={scaleOpener}
          fallbackFocus={root}
        >
          <CalibrationDialog
            declaredAreaM2={declaredAreaM2}
            initial={calibrating.initial}
            onApplied={(text) => {
              setAnnouncement(text)
              setCalibrating(null)
            }}
            onTrace={
              sheet
                ? () => {
                    // the focus goes back to the plan, where the two clicks are
                    setCalibrating(null)
                    setTool('scale')
                    setToCanvas((n) => n + 1)
                    setAnnouncement('Scale tool: click both ends of a known length. Esc cancels.')
                  }
                : undefined
            }
          />
        </Drawer>
      )}
    </div>
  )
}
