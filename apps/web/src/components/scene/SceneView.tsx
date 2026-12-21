import { Canvas } from '@react-three/fiber'
import { useEffect, useId, useMemo, useState } from 'react'
import { Color, LinearSRGBColorSpace, MeshStandardMaterial } from 'three'
import { buildSceneGeometry } from '../../lib/scene3d/build-scene-geometry'
import { CAMERA_FOV_DEG, overviewCamera } from '../../lib/scene3d/camera'
import type { LinearRgb } from '../../lib/scene3d/color'
import type { Scene } from '../../lib/scene/schema'
import { buildColliders } from '../../lib/scene3d/walk'
import { Button } from '../ui/Button'
import { HoldToWalk } from './HoldToWalk'
import { Orbit } from './Orbit'
import { Walk } from './Walk'
import { attachWalkInput, createWalkInput, holdAdvance } from './walk-input'

type Mode = 'orbit' | 'walk'
const MODES: readonly { mode: Mode; label: string }[] = [
  { mode: 'orbit', label: 'Orbit' },
  { mode: 'walk', label: 'Walk' },
]
const WALK_HELP =
  'Walk forward and back with W and S or the up and down arrow keys, and step sideways with A and D. Turn with Q and E or the left and right arrow keys. Drag to look around. Entering Walk moves the focus to the view.'

const areaText = (m2: number) => `${Number(m2.toFixed(1))} m²`

// One material per distinct colour, shared by every wall and floor that uses it.
function materialsByColor(colors: readonly LinearRgb[]) {
  const map = new Map<string, MeshStandardMaterial>()
  for (const rgb of colors) {
    const key = rgb.join(',')
    if (!map.has(key)) {
      const color = new Color().setRGB(...rgb, LinearSRGBColorSpace)
      map.set(key, new MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 }))
    }
  }
  return (rgb: LinearRgb) => map.get(rgb.join(','))!
}

function build(scene: Scene) {
  const geometry = buildSceneGeometry(scene)
  const nodes = [...geometry.walls, ...geometry.rooms]
  const materialOf = materialsByColor(nodes.map((n) => n.color))
  return { ...geometry, materialOf, nodes }
}

export function SceneView({ scene }: { scene: Scene }) {
  const built = useMemo(() => build(scene), [scene])
  const { walls, rooms, materialOf, nodes } = built
  const overview = useMemo(() => overviewCamera(scene), [scene])
  // Free GPU buffers of the previous scene. Safe under StrictMode: three re-uploads a disposed
  // geometry or material the next time it is drawn.
  useEffect(
    () => () => {
      nodes.forEach((n) => {
        n.geometry.dispose()
        materialOf(n.color).dispose()
      })
    },
    [nodes, materialOf],
  )
  const colliders = useMemo(() => buildColliders(scene), [scene])
  const input = useMemo(() => createWalkInput(), [])
  const [mode, setMode] = useState<Mode>('orbit')
  const walking = mode === 'walk'
  const [room, setRoom] = useState<string | null>(null)
  const [surface, setSurface] = useState<HTMLDivElement | null>(null)
  const helpId = useId()
  // Keys go to the focused surface only, so Tab can still leave it.
  useEffect(() => {
    if (!walking || !surface) return
    surface.focus({ preventScroll: true })
    return attachWalkInput(surface, input)
  }, [walking, surface, input])
  const total = rooms.reduce((sum, r) => sum + r.extras.vtg.areaM2, 0)
  const label = `3D view of the floor plan: ${rooms.length} rooms, ${areaText(total)} in total.`

  return (
    <div>
      <div role="group" aria-label="View mode" className="mb-3 flex gap-2">
        {MODES.map((m) => (
          <Button
            key={m.mode}
            variant={mode === m.mode ? 'primary' : 'secondary'}
            aria-pressed={mode === m.mode}
            onClick={() => {
              setMode(m.mode)
              setRoom(null)
            }}
          >
            {m.label}
          </Button>
        ))}
      </div>
      <div className="relative">
        <div
          ref={setSurface}
          role={walking ? 'application' : 'img'}
          tabIndex={walking ? 0 : undefined}
          aria-label={label}
          aria-describedby={walking ? helpId : undefined}
          className={`h-[28rem] w-full rounded-lg bg-ivory ${walking ? 'touch-none' : ''}`}
        >
          <Canvas
            frameloop="demand"
            camera={{ position: [...overview.position], fov: CAMERA_FOV_DEG, near: 0.05, far: 200 }}
          >
            <ambientLight intensity={1.2} />
            <directionalLight position={[6, 10, 4]} intensity={1.5} />
            {walking ? (
              <Walk scene={scene} blockers={colliders} input={input} onRoom={setRoom} />
            ) : (
              <Orbit view={overview} />
            )}
            {[...walls, ...rooms].map((n) => (
              <mesh
                key={n.name}
                name={n.name}
                geometry={n.geometry}
                material={materialOf(n.color)}
                userData={n.extras}
              />
            ))}
          </Canvas>
        </div>
        {walking && <HoldToWalk onHold={(held) => holdAdvance(input, held)} />}
      </div>
      <div aria-live="polite" className="sr-only">
        {room && `You are in ${room}`}
      </div>
      {walking && (
        <p id={helpId} className="mt-2 text-label text-fg-muted">
          {WALK_HELP}
        </p>
      )}
      <ul aria-label="Rooms" className="sr-only">
        {rooms.map((r) => (
          <li key={r.name}>{`${r.extras.vtg.name}: ${areaText(r.extras.vtg.areaM2)}`}</li>
        ))}
      </ul>
    </div>
  )
}
