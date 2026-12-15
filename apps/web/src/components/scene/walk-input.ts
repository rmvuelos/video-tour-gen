import { axesFromKeys, WALK_KEYS, type WalkAxes } from '../../lib/scene3d/walk'

/** Plain mutable state shared by the DOM listeners and the frame loop; no React in between. */
export interface WalkInput {
  /** `KeyboardEvent.code` of the walk keys currently held. */
  keys: Set<string>
  /** The on-screen "walk forward" control is held (touch). */
  advance: boolean
  /** Yaw (radians, counter-clockwise) from dragging, not yet applied by the frame loop. */
  lookYaw: number
  /** Asks the canvas for a frame; set by the loop while it is mounted. */
  wake: () => void
}

export const createWalkInput = (): WalkInput => ({
  keys: new Set(),
  advance: false,
  lookYaw: 0,
  wake: () => {},
})

/** The frame loop registers how to ask for a frame; the returned function unregisters it. */
export function connectLoop(input: WalkInput, wake: () => void): () => void {
  input.wake = wake
  return () => {
    input.wake = () => {}
  }
}

/** The on-screen control was pressed or released. */
export function holdAdvance(input: WalkInput, held: boolean) {
  input.advance = held
  input.wake()
}

/** Reads the keys and the touch control as axes, and takes the pending drag yaw (once). */
export function takeInput(input: WalkInput): { axes: WalkAxes; look: number } {
  const axes = axesFromKeys(input.keys)
  const forward = Math.min(1, axes.forward + (input.advance ? 1 : 0))
  const look = input.lookYaw
  input.lookYaw = 0
  return { axes: { ...axes, forward }, look }
}

// Dragging right turns the view left, as if the scene were grabbed (Street View style).
export const LOOK_RAD_PER_PX = 0.005

/** Wires keyboard and pointer (mouse, pen, touch) on `surface`; returns the cleanup. */
export function attachWalkInput(surface: HTMLElement, input: WalkInput): () => void {
  let drag: { pointerId: number; x: number } | null = null

  const onKeyDown = (e: KeyboardEvent) => {
    // Browser and OS shortcuts (Ctrl+E, Alt+Left...) stay theirs.
    if (e.ctrlKey || e.metaKey || e.altKey || !WALK_KEYS.has(e.code)) return
    e.preventDefault() // arrows would scroll the page
    input.keys.add(e.code)
    input.wake()
  }
  const onKeyUp = (e: KeyboardEvent) => void input.keys.delete(e.code)
  const releaseAll = () => {
    input.keys.clear()
    drag = null
  }
  const forgetAll = () => {
    releaseAll()
    input.advance = false
    input.lookYaw = 0
  }
  const onPointerDown = (e: PointerEvent) => {
    if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return
    drag = { pointerId: e.pointerId, x: e.clientX }
    surface.setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent) => {
    if (!drag || drag.pointerId !== e.pointerId) return
    input.lookYaw += (e.clientX - drag.x) * LOOK_RAD_PER_PX
    drag.x = e.clientX
    input.wake()
  }
  const onContextMenu = (e: Event) => e.preventDefault()
  const onPointerEnd = (e: PointerEvent) => {
    if (drag?.pointerId === e.pointerId) drag = null
  }

  surface.addEventListener('keydown', onKeyDown)
  surface.addEventListener('keyup', onKeyUp)
  surface.addEventListener('blur', releaseAll)
  surface.addEventListener('pointerdown', onPointerDown)
  surface.addEventListener('pointermove', onPointerMove)
  surface.addEventListener('pointerup', onPointerEnd)
  surface.addEventListener('pointercancel', onPointerEnd)
  surface.addEventListener('contextmenu', onContextMenu) // a long press would open it mid-drag
  return () => {
    surface.removeEventListener('keydown', onKeyDown)
    surface.removeEventListener('keyup', onKeyUp)
    surface.removeEventListener('blur', releaseAll)
    surface.removeEventListener('pointerdown', onPointerDown)
    surface.removeEventListener('pointermove', onPointerMove)
    surface.removeEventListener('pointerup', onPointerEnd)
    surface.removeEventListener('pointercancel', onPointerEnd)
    surface.removeEventListener('contextmenu', onContextMenu)
    forgetAll()
  }
}
