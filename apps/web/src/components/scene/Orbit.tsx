import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

// The target sits at eye height, so a polar limit of 90 deg keeps the camera above the floor.
const MIN_DISTANCE_M = 0.5
const MAX_DISTANCE_M = 30

export function Orbit({ target }: { target: readonly [number, number, number] }) {
  const camera = useThree((s) => s.camera)
  const dom = useThree((s) => s.gl.domElement)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    const controls = new OrbitControls(camera, dom)
    controls.minDistance = MIN_DISTANCE_M
    controls.maxDistance = MAX_DISTANCE_M
    controls.maxPolarAngle = Math.PI / 2
    controls.target.set(...target)
    controls.update()
    const onChange = () => invalidate()
    controls.addEventListener('change', onChange)
    return () => {
      controls.removeEventListener('change', onChange)
      controls.dispose()
    }
  }, [camera, dom, invalidate, target])
  return null
}
