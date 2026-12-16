import { lazy, Suspense } from 'react'
import { PreflightProvider } from '../lib/preflight/context'
import { smallFlat } from '../lib/preflight/test-scene'
import { syntheticPlanUrl } from './synthetic-plan'

// Like the 3D scene page: the editor loads in its own chunk, never with the main bundle.
const PlanCanvas = lazy(() =>
  import('../components/preflight/PlanCanvas').then((m) => ({ default: m.PlanCanvas })),
)

const plan = smallFlat.plan!
const planUrl = syntheticPlanUrl(smallFlat)

export default function PreflightDevPage() {
  return (
    <main className="p-8">
      <h1 className="mb-4 text-title font-semibold text-fg">preflight editor (dev)</h1>
      <PreflightProvider initialScene={smallFlat}>
        <Suspense fallback={<p>Loading the editor…</p>}>
          <PlanCanvas planUrl={planUrl} widthPx={plan.widthPx} heightPx={plan.heightPx} />
        </Suspense>
      </PreflightProvider>
    </main>
  )
}
