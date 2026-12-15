import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import type { Scene } from '../../lib/scene/schema'
import {
  lookWalk,
  startWalk,
  stepWalk,
  walkCamera,
  type Blocker,
  type WalkState,
} from '../../lib/scene3d/walk'
import { connectLoop, takeInput, type WalkInput } from './walk-input'

/** First-person camera for the canvas. It draws only while there is movement (frameloop demand). */
export function Walk({
  scene,
  blockers,
  input,
}: {
  scene: Scene
  blockers: readonly Blocker[]
  input: WalkInput
}) {
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const { eyeHeightM } = scene.tour.start
  const state = useRef<WalkState | null>(null)

  useEffect(() => {
    const place = (s: WalkState) => {
      const { position, target } = walkCamera(s, eyeHeightM)
      camera.position.set(...position)
      camera.lookAt(...target)
    }
    const start = startWalk(scene, blockers)
    state.current = start
    place(start)
    const disconnect = connectLoop(input, invalidate)
    invalidate()
    return () => {
      disconnect()
      state.current = null
      place(start) // so the orbit view starts from the same place again
      invalidate()
    }
  }, [camera, invalidate, scene, blockers, input, eyeHeightM])

  useFrame((_, dt) => {
    const current = state.current
    if (!current) return
    const { axes, look } = takeInput(input)
    const moving = axes.forward !== 0 || axes.strafe !== 0 || axes.turn !== 0
    if (!moving && look === 0) return
    let next = lookWalk(current, look)
    if (moving) next = stepWalk(next, axes, dt, blockers)
    state.current = next
    const { position, target } = walkCamera(next, eyeHeightM)
    camera.position.set(...position)
    camera.lookAt(...target)
    if (moving) invalidate() // keep the loop going until the keys are released
  })
  return null
}
