import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

import { MAX_DISTANCE_M, MIN_DISTANCE_M, type StartCamera } from '../../lib/scene3d/camera'

/** The overview of the plan: the camera starts at `view.position`, looking at `view.target`. */
export function Orbit({ view }: { view: StartCamera }) {
  const camera = useThree((s) => s.camera)
  const dom = useThree((s) => s.gl.domElement)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    const controls = new OrbitControls(camera, dom)
    controls.minDistance = MIN_DISTANCE_M
    controls.maxDistance = MAX_DISTANCE_M
    controls.maxPolarAngle = Math.PI / 2 // the target is on the floor: never under it
    camera.position.set(...view.position) // also when coming back from Walk
    controls.target.set(...view.target)
    controls.update()
    const onChange = () => invalidate()
    controls.addEventListener('change', onChange)
    return () => {
      controls.removeEventListener('change', onChange)
      controls.dispose()
    }
  }, [camera, dom, invalidate, view])
  return null
}
