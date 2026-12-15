import { Canvas } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Color, LinearSRGBColorSpace, MeshStandardMaterial } from 'three'
import { buildSceneGeometry } from '../../lib/scene3d/build-scene-geometry'
import type { LinearRgb } from '../../lib/scene3d/color'
import type { SceneInput } from '../../lib/scene3d/types'
import { Orbit } from './Orbit'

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

function build(scene: SceneInput) {
  const geometry = buildSceneGeometry(scene)
  const nodes = [...geometry.walls, ...geometry.rooms]
  const materialOf = materialsByColor(nodes.map((n) => n.color))
  return { ...geometry, materialOf, nodes }
}

// TODO: SceneInput is a local minimal type; switch to the zod type from lib/scene/schema.ts (PR 2b).
export function SceneView({ scene }: { scene: SceneInput }) {
  const built = useMemo(() => build(scene), [scene])
  const { walls, rooms, camera, materialOf, nodes } = built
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
  const total = rooms.reduce((sum, r) => sum + r.extras.vtg.areaM2, 0)
  const label = `3D view of the floor plan: ${rooms.length} rooms, ${areaText(total)} in total.`

  return (
    <div>
      <div role="img" aria-label={label} className="h-[28rem] w-full rounded-lg bg-ivory">
        <Canvas
          frameloop="demand"
          camera={{ position: [...camera.position], fov: 60, near: 0.05, far: 200 }}
        >
          <ambientLight intensity={1.2} />
          <directionalLight position={[6, 10, 4]} intensity={1.5} />
          <Orbit target={camera.target} />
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
      <ul aria-label="Rooms" className="sr-only">
        {rooms.map((r) => (
          <li key={r.name}>{`${r.extras.vtg.name}: ${areaText(r.extras.vtg.areaM2)}`}</li>
        ))}
      </ul>
    </div>
  )
}
