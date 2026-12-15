import { useFrame, useThree } from '@react-three/fiber'
import { useCallback, useEffect, useRef } from 'react'
import type { Scene } from '../../lib/scene/schema'
import {
  frameDt,
  lookWalk,
  roomAt,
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
  onRoom,
}: {
  scene: Scene
  blockers: readonly Blocker[]
  input: WalkInput
  /** Called with the room name when the walker enters a different room (and at the start). */
  onRoom?: (name: string) => void
}) {
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const { eyeHeightM } = scene.tour.start
  const state = useRef<WalkState | null>(null)
  const wasMoving = useRef(false)
  const lastRoom = useRef<string | null>(null)
  const onRoomRef = useRef(onRoom)
  useEffect(() => {
    onRoomRef.current = onRoom
  })
  const announce = useCallback(
    (s: WalkState) => {
      const room = roomAt(scene, s)
      if (room === null || room === lastRoom.current) return
      lastRoom.current = room
      onRoomRef.current?.(room)
    },
    [scene],
  )

  useEffect(() => {
    const place = (s: WalkState) => {
      const { position, target } = walkCamera(s, eyeHeightM)
      camera.position.set(...position)
      camera.lookAt(...target)
    }
    const start = startWalk(scene, blockers)
    state.current = start
    lastRoom.current = null
    announce(start)
    place(start)
    const disconnect = connectLoop(input, invalidate)
    invalidate()
    return () => {
      disconnect()
      state.current = null
      place(start) // so the orbit view starts from the same place again
      invalidate()
    }
  }, [camera, invalidate, scene, blockers, input, eyeHeightM, announce])

  useFrame((_, dt) => {
    const current = state.current
    if (!current) return
    const { axes, look } = takeInput(input)
    const moving = axes.forward !== 0 || axes.strafe !== 0 || axes.turn !== 0
    if (!moving && look === 0) {
      wasMoving.current = false
      return
    }
    let next = lookWalk(current, look)
    if (moving) next = stepWalk(next, axes, frameDt(dt, wasMoving.current), blockers)
    wasMoving.current = moving
    state.current = next
    announce(next)
    const { position, target } = walkCamera(next, eyeHeightM)
    camera.position.set(...position)
    camera.lookAt(...target)
    if (moving) invalidate() // keep the loop going until the keys are released
  })
  return null
}
