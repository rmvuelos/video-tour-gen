// The elements of the canvas as a flat list in reading order: the keyboard walks it and the
// inspector shows it as the text alternative of the drawing (WCAG 1.1.1, 2.1.1).
import { polygonArea } from '../scene/geometry'
import type { Scene } from '../scene/schema'

type ItemKind = 'wall' | 'opening' | 'room' | 'photo' | 'start'
export type PlanItem = { kind: ItemKind; id: string; label: string }

export const itemKey = (item: { kind: string; id: string }) => `${item.kind}:${item.id}`

const TYPE_NAME = { door: 'Door', window: 'Window', opening: 'Opening' } as const

/** Rooms first, then each wall followed by its openings, then the photos and the tour start. */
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
  const photos = scene.photos.map((p, i): PlanItem => {
    const room = level.rooms.find((r) => r.id === p.roomId)
    const where = room ? `in ${room.name === '' ? '(no name)' : room.name}` : 'no room'
    const pose = p.pose ? '' : ', no position on the plan'
    return { kind: 'photo', id: p.fileId, label: `Photo ${i + 1}, ${where}${pose}` }
  })
  return [...rooms, ...walls, ...photos, { kind: 'start', id: 'start', label: 'Tour start' }]
}
