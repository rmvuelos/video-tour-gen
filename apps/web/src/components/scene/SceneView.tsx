import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Color, LinearSRGBColorSpace } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { buildSceneGeometry } from '../../lib/scene3d/build-scene-geometry'
import type { SceneInput } from '../../lib/scene3d/types'

const areaText = (m2: number) => `${Number(m2.toFixed(1))} m²`

function Orbit({ target }: { target: readonly [number, number, number] }) {
  const camera = useThree((s) => s.camera)
  const dom = useThree((s) => s.gl.domElement)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    const controls = new OrbitControls(camera, dom)
    controls.target.set(...target)
    controls.update()
    const onChange = () => invalidate()
    controls.addEventListener('change', onChange)
    return () => controls.dispose()
  }, [camera, dom, invalidate, target])
  return null
}

// TODO: SceneInput is a local minimal type; switch to the zod type from lib/scene/schema.ts (PR 2b).
export function SceneView({ scene }: { scene: SceneInput }) {
  const geometry = useMemo(() => buildSceneGeometry(scene), [scene])
  const { walls, rooms, camera } = geometry
  const total = rooms.reduce((sum, r) => sum + r.extras.vtg.areaM2, 0)
  const label = `3D view of the floor plan: ${rooms.length} rooms, ${areaText(total)} in total. Drag to look around.`
  const material = (rgb: readonly [number, number, number]) => (
    <meshStandardMaterial
      color={new Color().setRGB(...rgb, LinearSRGBColorSpace)}
      roughness={0.9}
    />
  )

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
          {walls.map((w) => (
            <mesh key={w.name} name={w.name} geometry={w.geometry} userData={w.extras}>
              {material(w.color)}
            </mesh>
          ))}
          {rooms.map((r) => (
            <mesh key={r.name} name={r.name} geometry={r.geometry} userData={r.extras}>
              {material(r.color)}
            </mesh>
          ))}
        </Canvas>
      </div>
      <ul className="sr-only">
        {rooms.map((r) => (
          <li key={r.name}>{`${r.extras.vtg.name}: ${areaText(r.extras.vtg.areaM2)}`}</li>
        ))}
      </ul>
    </div>
  )
}
