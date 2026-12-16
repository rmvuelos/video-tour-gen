// "Confirm" (D-30): the datum at a provenance path becomes `user`. Typed per path, no casts.
import type { Level, Scene } from '../scene/schema'
import { merge } from './same'

export const USER = { source: 'user' } as const

const inLevel = (scene: Scene, fn: (level: Level) => Level): Scene => {
  const level = scene.levels[0]!
  const next = fn(level)
  return next === level ? scene : { ...scene, levels: [next] }
}

/** `fn` on the item at `index`; the same array when it is missing or unchanged. */
function at<T>(items: T[], index: number, fn: (item: T) => T): T[] {
  const item = items[index]
  if (item === undefined) return items
  const next = fn(item)
  return next === item ? items : items.map((x, i) => (i === index ? next : x))
}

const RULES: [RegExp, (scene: Scene, groups: string[]) => Scene][] = [
  [
    /^\/plan\/calibration\/prov$/,
    (scene) => {
      const { plan } = scene
      // the backend only accepts `default` for an assumed scale: there is nothing to confirm
      if (!plan || plan.calibration.method === 'assumed') return scene
      const calibration = merge(plan.calibration, { prov: USER })
      return calibration === plan.calibration ? scene : { ...scene, plan: { ...plan, calibration } }
    },
  ],
  [/^\/levels\/0\/heightProv$/, (scene) => inLevel(scene, (l) => merge(l, { heightProv: USER }))],
  [
    /^\/levels\/0\/walls\/(\d+)\/prov$/,
    (scene, [w]) =>
      inLevel(scene, (l) => {
        const walls = at(l.walls, Number(w), (wall) => merge(wall, { prov: USER }))
        return walls === l.walls ? l : { ...l, walls }
      }),
  ],
  [
    /^\/levels\/0\/walls\/(\d+)\/openings\/(\d+)\/prov$/,
    (scene, [w, o]) =>
      inLevel(scene, (l) => {
        const walls = at(l.walls, Number(w), (wall) => {
          const openings = at(wall.openings, Number(o), (op) => merge(op, { prov: USER }))
          return openings === wall.openings ? wall : { ...wall, openings }
        })
        return walls === l.walls ? l : { ...l, walls }
      }),
  ],
  [
    /^\/levels\/0\/rooms\/(\d+)\/(prov|labelProv)$/,
    (scene, [r, key]) =>
      inLevel(scene, (l) => {
        const rooms = at(l.rooms, Number(r), (room) =>
          merge(room, key === 'labelProv' ? { labelProv: USER } : { prov: USER }),
        )
        return rooms === l.rooms ? l : { ...l, rooms }
      }),
  ],
  [
    /^\/materials\/(\d+)\/prov$/,
    (scene, [m]) => {
      const materials = at(scene.materials, Number(m), (mat) => merge(mat, { prov: USER }))
      return materials === scene.materials ? scene : { ...scene, materials }
    },
  ],
  [
    /^\/photos\/(\d+)\/assignmentProv$/,
    (scene, [p]) => {
      const photos = at(scene.photos, Number(p), (photo) => merge(photo, { assignmentProv: USER }))
      return photos === scene.photos ? scene : { ...scene, photos }
    },
  ],
  [
    /^\/photos\/(\d+)\/pose\/prov$/,
    (scene, [p]) => {
      const photos = at(scene.photos, Number(p), (photo) => {
        const pose = photo.pose && merge(photo.pose, { prov: USER })
        return pose === photo.pose || pose === undefined ? photo : { ...photo, pose }
      })
      return photos === scene.photos ? scene : { ...scene, photos }
    },
  ],
  [
    /^\/tour\/start\/prov$/,
    (scene) => {
      const start = merge(scene.tour.start, { prov: USER })
      return start === scene.tour.start ? scene : { ...scene, tour: { start } }
    },
  ],
]

export function confirmAt(scene: Scene, path: string): Scene {
  for (const [pattern, apply] of RULES) {
    const match = pattern.exec(path)
    if (match) return apply(scene, match.slice(1))
  }
  return scene
}
