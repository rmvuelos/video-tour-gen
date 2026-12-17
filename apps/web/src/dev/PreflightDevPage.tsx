import { lazy, Suspense } from 'react'
import { PreflightProvider } from '../lib/preflight/context'
import { smallFlat } from '../lib/preflight/test-scene'
import { syntheticPhotoThumbs } from './synthetic-photos'
import { syntheticPlanUrl } from './synthetic-plan'

// Like the 3D scene page: the editor loads in its own chunk, never with the main bundle.
const PreflightEditor = lazy(() =>
  import('../components/preflight/PreflightEditor').then((m) => ({ default: m.PreflightEditor })),
)

const plan = smallFlat.plan!
const planUrl = syntheticPlanUrl(smallFlat)
const photoThumbs = syntheticPhotoThumbs(smallFlat)

export default function PreflightDevPage() {
  return (
    <main className="p-8">
      <h1 className="mb-4 text-title font-semibold text-fg">preflight editor (dev)</h1>
      <PreflightProvider initialScene={smallFlat}>
        <Suspense fallback={<p>Loading the editor…</p>}>
          <PreflightEditor
            planUrl={planUrl}
            widthPx={plan.widthPx}
            heightPx={plan.heightPx}
            declaredAreaM2={plan.calibration.areaM2}
            photoThumbs={photoThumbs}
          />
        </Suspense>
      </PreflightProvider>
    </main>
  )
}
