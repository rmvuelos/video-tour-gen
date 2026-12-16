import { lazy, Suspense, useRef, useState } from 'react'
import { reviewItems } from '../../lib/preflight/approval'
import { usePreflight } from '../../lib/preflight/context'
import { photosSummary } from '../../lib/preflight/inspector-data'
import type { Point } from '../../lib/scene/schema'
import { useMinWidth } from '../../lib/use-min-width'
import { Button } from '../ui/Button'
import { Drawer } from '../ui/Drawer'
import { Inspector } from './Inspector'
import { PlanCanvas } from './PlanCanvas'
import { ChipRow, PhotosChip, ReviewChip, ToolBar, ViewToggle, type ViewMode } from './PlanOverlays'

// three and R3F load with the 3D preview only, never with the editor itself.
const SceneView = lazy(() => import('../scene/SceneView').then((m) => ({ default: m.SceneView })))

type Props = {
  planUrl: string | null
  widthPx: number
  heightPx: number
  /** The m² the person declared for the project. */
  declaredAreaM2?: number | undefined
}

/**
 * The editor area of the pre-flight step (frame 02): canvas and inspector. From 1280 px they sit
 * side by side; below, the inspector opens from a Details button (D-28, gate §6).
 */
export function PreflightEditor({ planUrl, widthPx, heightPx, declaredAreaM2 }: Props) {
  const { state } = usePreflight()
  const wide = useMinWidth('--breakpoint-editor')
  const sheet = useMinWidth('--breakpoint-sheet')
  const [mode, setMode] = useState<ViewMode>('plan')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [reveal, setReveal] = useState<{ point: Point; nonce: number } | null>(null)
  const detailsButton = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)

  const photos = photosSummary(state.scene)
  const chips = {
    left: <ReviewChip count={reviewItems(state.scene).length} />,
    right: <PhotosChip assigned={photos.assigned} total={photos.total} />,
  }
  const inspector = (
    <Inspector
      declaredAreaM2={declaredAreaM2}
      onCenter={(point) => {
        setReveal((prev) => ({ point, nonce: (prev?.nonce ?? 0) + 1 }))
        setDrawerOpen(false) // the drawer covers the canvas: close it to show where it went
      }}
    />
  )

  return (
    <div ref={root} tabIndex={-1} className="outline-none">
      <div
        inert={drawerOpen}
        className={wide ? 'grid grid-cols-[minmax(0,1fr)_var(--spacing-summary)] gap-card' : ''}
      >
        <div className="relative">
          {!wide && (
            <div className="mb-3 flex justify-end">
              <Button
                ref={detailsButton}
                variant="secondary"
                aria-haspopup="dialog"
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen(true)}
              >
                Details
              </Button>
            </div>
          )}
          <div className="relative">
            <div className="absolute top-6 right-6 left-6 z-10 flex items-start justify-between gap-3 [&>*]:pointer-events-auto pointer-events-none">
              {mode === 'plan' ? <ToolBar /> : <span />}
              <ViewToggle mode={mode} onChange={setMode} />
            </div>
            {mode === 'plan' ? (
              <PlanCanvas
                planUrl={planUrl}
                widthPx={widthPx}
                heightPx={heightPx}
                reveal={reveal}
                chips={chips}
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
        </div>
        {wide && inspector}
      </div>
      {!wide && drawerOpen && (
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
    </div>
  )
}
