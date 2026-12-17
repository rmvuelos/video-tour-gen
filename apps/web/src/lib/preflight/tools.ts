// The drawing tools of the toolbar, their keys and the defaults of what they draw.
import type { Point, Scene } from '../scene/schema'

export type Tool = 'select' | 'wall' | 'door' | 'window' | 'room' | 'scale' | 'start'
type ToolInfo = { tool: Tool; label: string; key: string }

/** In toolbar order. One letter each, no modifiers (gate §3.2). */
export const TOOLS: readonly ToolInfo[] = [
  { tool: 'select', label: 'Select', key: 'v' },
  { tool: 'wall', label: 'Wall', key: 'w' },
  { tool: 'door', label: 'Door', key: 'd' },
  { tool: 'window', label: 'Window', key: 'n' },
  { tool: 'room', label: 'Room', key: 'r' },
  { tool: 'scale', label: 'Scale', key: 's' },
  { tool: 'start', label: 'Tour start', key: 't' },
]

export function toolForKey(key: string): Tool | null {
  return TOOLS.find((t) => t.key === key.toLowerCase())?.tool ?? null
}

export const PERIMETER_M = 0.2
export const INTERIOR_M = 0.1
const MARGIN_M = 0.3 // a wall this far inside the outline of the others is an interior one

/**
 * The thickness a new wall gets (scene plan §3.5): 0.20 on the outline, 0.10 inside it.
 * shortcut: "inside" means its middle is within the box of the existing walls, not within the
 * flat's real outline; revisit if flats with courtyards or L shapes get the wrong default.
 */
export function wallThickness(scene: Scene, a: Point, b: Point): number {
  const ends = scene.levels[0]!.walls.flatMap((w) => [w.a, w.b])
  if (ends.length === 0) return PERIMETER_M
  const [xs, ys] = [ends.map((p) => p[0]), ends.map((p) => p[1])]
  const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const inside =
    mx > Math.min(...xs) + MARGIN_M &&
    mx < Math.max(...xs) - MARGIN_M &&
    my > Math.min(...ys) + MARGIN_M &&
    my < Math.max(...ys) - MARGIN_M
  return inside ? INTERIOR_M : PERIMETER_M
}

/** What each tool needs the person to know, read after the general instructions. */
export const TOOL_HELP: Record<Tool, string> = {
  select: '',
  wall: 'Wall tool: click to start a wall and click each corner. Double-click or Esc to finish. Alt turns snapping off.',
  door: 'Door tool: click on a wall to place a door 0.80 m wide. Change its size in the inspector.',
  window:
    'Window tool: click on a wall to place a window 1.20 m wide with a 0.90 m sill. Change it in the inspector.',
  start:
    'Tour start tool: press where the tour begins and drag to point where it looks. Inside a room only; the keyboard way is the inspector.',
  scale:
    'Scale tool: click one end of a length you know on the plan, then the other end. A form opens to type its length in metres. The keyboard way is the Scale row of the inspector.',
  room: 'Room tool: click inside a closed loop of walls to make the room. Shift and click draws the outline by hand; Enter or double-click closes it, Esc discards it.',
}
