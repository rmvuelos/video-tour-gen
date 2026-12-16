// The elements of the canvas as a flat list in reading order: the keyboard walks it and the
// inspector shows it as the text alternative of the drawing (WCAG 1.1.1, 2.1.1).
import { polygonArea } from '../scene/geometry'
import type { Scene } from '../scene/schema'
import type { EditorState } from './editor'

export type Selection = EditorState['selection']
export type ItemKind = 'wall' | 'opening' | 'room'
export type PlanItem = { kind: ItemKind; id: string; label: string }

export const itemKey = (item: { kind: string; id: string }) => `${item.kind}:${item.id}`

const TYPE_NAME = { door: 'Door', window: 'Window', opening: 'Opening' } as const

/** Rooms first, then each wall followed by its openings. */
export function planItems(scene: Scene): PlanItem[] {
  const level = scene.levels[0]!
  const rooms = level.rooms.map((r): PlanItem => {
    const name = r.name === '' ? '(no name)' : r.name
    return {
      kind: 'room',
      id: r.id,
      label: `Room ${name}, ${polygonArea(r.polygon).toFixed(1)} m²`,
    }
  })
  const walls = level.walls.flatMap((w, i): PlanItem[] => [
    {
      kind: 'wall',
      id: w.id,
      label: `Wall ${i + 1}, ${Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]).toFixed(2)} m`,
    },
    ...w.openings.map((o): PlanItem => ({
      kind: 'opening',
      id: o.id,
      label: `${TYPE_NAME[o.type]} on wall ${i + 1}, ${o.widthM.toFixed(2)} m wide`,
    })),
  ])
  return [...rooms, ...walls]
}
