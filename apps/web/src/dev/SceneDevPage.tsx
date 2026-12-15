import { lazy, Suspense } from 'react'
import fixture from '../../../../shared/scene/fixtures/valid/small-flat.json'
import type { SceneInput } from '../lib/scene3d/types'

// three and R3F load with this chunk only, never with the main bundle.
const SceneView = lazy(() =>
  import('../components/scene/SceneView').then((m) => ({ default: m.SceneView })),
)

export default function SceneDevPage() {
  return (
    <main className="p-8">
      <h1 className="mb-4 text-title font-semibold text-fg">small-flat in 3D</h1>
      <Suspense fallback={<p>Loading 3D view…</p>}>
        <SceneView scene={fixture as unknown as SceneInput} />
      </Suspense>
    </main>
  )
}
