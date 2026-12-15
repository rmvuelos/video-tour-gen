import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Button } from '../ui/Button'

const HOLD_KEYS = [' ', 'Enter']

/** Touch (and mouse, and keyboard) control: walks forward for as long as it is held. */
export function HoldToWalk({ onHold }: { onHold: (held: boolean) => void }) {
  const latest = useRef(onHold)
  useEffect(() => {
    latest.current = onHold
  })
  // The control can vanish while held (mode switch): nothing would send the release.
  useEffect(() => () => latest.current(false), [])
  const release = () => onHold(false)
  const onKey = (held: boolean) => (e: KeyboardEvent) => {
    if (HOLD_KEYS.includes(e.key)) onHold(held)
  }
  return (
    <Button
      variant="secondary"
      className="absolute right-3 bottom-3 touch-none select-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId)
        onHold(true)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onBlur={release}
      onKeyDown={onKey(true)}
      onKeyUp={onKey(false)}
    >
      Hold to walk forward
    </Button>
  )
}
