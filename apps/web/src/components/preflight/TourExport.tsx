import { useRef, useState } from 'react'
import type { Scene } from '../../lib/scene/schema'
import { Alert } from '../ui/Alert'
import { Button } from '../ui/Button'

type Kind = 'GLB' | 'ZIP'

// three is imported on the press, never with the editor.
async function prepare(kind: Kind, scene: Scene, version: number): Promise<Blob> {
  if (kind === 'GLB') {
    const { exportSceneGlb } = await import('../../lib/scene3d/export-glb')
    return new Blob([await exportSceneGlb(scene, version)], { type: 'model/gltf-binary' })
  }
  const { exportSceneZip } = await import('../../lib/scene3d/export-scene-zip')
  return new Blob([(await exportSceneZip(scene, version)) as BlobPart], { type: 'application/zip' })
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

/** Downloads of the approved tour. The file name carries the version, never the project id. */
export function TourExport({ scene, version }: { scene: Scene; version: number }) {
  const [busy, setBusy] = useState<Kind | null>(null)
  const [done, setDone] = useState<Kind | null>(null)
  const [failed, setFailed] = useState<Kind | null>(null)
  const buttons = useRef<Partial<Record<Kind, HTMLButtonElement | null>>>({})

  async function run(kind: Kind) {
    if (busy) return
    setBusy(kind)
    setDone(null)
    setFailed(null)
    try {
      save(await prepare(kind, scene, version), `tour-v${version}.${kind.toLowerCase()}`)
      setDone(kind)
    } catch {
      setFailed(kind)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-3">
        {(['GLB', 'ZIP'] as const).map((kind) => (
          <Button
            key={kind}
            ref={(node) => void (buttons.current[kind] = node)}
            variant="secondary"
            aria-disabled={busy ? true : undefined}
            onClick={() => void run(kind)}
          >
            {busy === kind ? 'Preparing…' : `Download ${kind}`}
          </Button>
        ))}
      </div>
      <p role="status" className="sr-only">
        {busy && `Preparing your ${busy}…`}
        {done && `Your ${done} is ready.`}
      </p>
      {failed && (
        <Alert
          tone="error"
          className="w-full"
          action={{
            label: 'Try again',
            onClick: () => {
              buttons.current[failed]?.focus() // the Alert goes away with the press: keep the focus
              void run(failed)
            },
          }}
        >
          We could not prepare your {failed}.
        </Alert>
      )}
    </>
  )
}
