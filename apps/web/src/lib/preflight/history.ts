// What a history step did, in words, for "Undone: wall deleted" and "Redone: wall added".
import type { Scene } from '../scene/schema'
import { deepEqual } from './same'

type Item = { id: string }

/** The word for what happened to a list when going from `before` to `after`, or null. */
function listChange(noun: string, before: Item[], after: Item[]): string | null {
  const ids = (list: Item[]) => new Set(list.map((i) => i.id))
  const [was, is] = [ids(before), ids(after)]
  if (after.some((i) => !was.has(i.id))) return `${noun} added`
  if (before.some((i) => !is.has(i.id))) return `${noun} deleted`
  return deepEqual(before, after) ? null : `${noun} edited`
}

const PROV_KEYS = new Set(['prov', 'heightProv', 'labelProv', 'assignmentProv'])
/** The same data without who or what said it: two scenes equal in this only differ in provenance. */
function withoutProv(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutProv)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !PROV_KEYS.has(key))
      .map(([key, v]) => [key, withoutProv(v)]),
  )
}

/** One phrase for the difference between two scenes; the first thing that differs wins. */
export function describeChange(before: Scene, after: Scene): string {
  const [a, b] = [before.levels[0]!, after.levels[0]!]
  const openings = (s: typeof a) => s.walls.flatMap((w) => w.openings)
  const bare = (s: typeof a) => s.walls.map((w) => ({ ...w, openings: [] })) // openings count apart
  const onlyProv = !deepEqual(before, after) && deepEqual(withoutProv(before), withoutProv(after))
  return (
    (deepEqual(before.plan?.calibration, after.plan?.calibration) ? null : 'scale changed') ??
    (onlyProv ? 'confirmed' : null) ??
    listChange('wall', bare(a), bare(b)) ??
    listChange('opening', openings(a), openings(b)) ??
    listChange('room', a.rooms, b.rooms) ??
    (deepEqual(before.photos, after.photos) ? null : 'photo assignment changed') ??
    (a.heightM !== b.heightM ? 'wall height changed' : null) ??
    (deepEqual(before.tour, after.tour) ? null : 'tour start changed') ??
    'change'
  )
}
