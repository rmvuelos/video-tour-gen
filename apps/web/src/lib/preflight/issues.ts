// What the server rejects on save (a 422 with paths into the scene), in the words of the editor.
import type { SceneIssue } from '../scene'
import type { Scene } from '../scene/schema'
import { describePath, locate, type Location } from './inspector-data'
import { itemKey } from './plan-items'

const TEXT: Record<string, string> = {
  opening_out_of_wall: 'The opening does not fit in this wall.',
  opening_too_tall: 'The opening is taller than the wall.',
  opening_overlap: 'Two openings overlap on this wall.',
  wall_too_short: 'This wall is too short. Make it longer or delete it.',
  polygon_not_simple: 'The outline of this room crosses itself.',
  room_too_small: 'This room is too small.',
  tour_start_outside_room: 'The tour start must be inside a room.',
  unknown_room: 'This photo points to a room that does not exist.',
  unknown_material: 'This uses a material that does not exist.',
  photo_not_found: 'This photo is no longer in the project.',
  plan_not_found: 'The plan is no longer in the project.',
}

export function issueText(code: string): string {
  const words = code.replaceAll('_', ' ')
  return TEXT[code] ?? `${words.charAt(0).toUpperCase()}${words.slice(1)}.`
}

// the provenance path of the element a scene path points into, which describePath and locate know
function elementPath(path: string | null): string | null {
  if (path === null) return null
  const place = /^(\/levels\/0\/walls\/\d+(?:\/openings\/\d+)?|\/levels\/0\/rooms\/\d+)(?:\/|$)/
  const photo = /^(\/photos\/\d+)(?:\/|$)/
  const start = /^\/tour\/start(?:\/|$)/
  const [, element] = place.exec(path) ?? []
  if (element) return `${element}/prov`
  const [, picture] = photo.exec(path) ?? []
  if (picture) return `${picture}/assignmentProv`
  return start.test(path) ? '/tour/start/prov' : null
}

export function issuePlace(scene: Scene, path: string | null): Location | null {
  const element = elementPath(path)
  return element === null ? null : locate(scene, element)
}

export function issueName(scene: Scene, path: string | null): string {
  const element = elementPath(path)
  return element === null ? 'The plan' : describePath(scene, element)
}

const DRAWN = new Set(['wall', 'opening', 'room'])

/** The keys (`kind:id`) of the walls, openings and rooms of the canvas that have a problem. */
export function issueKeys(scene: Scene, issues: readonly SceneIssue[]): string[] {
  const keys = issues
    .map((issue) => issuePlace(scene, issue.path)?.selection)
    .filter((selection) => selection !== undefined && DRAWN.has(selection.kind))
    .map((selection) => itemKey(selection))
  return [...new Set(keys)]
}
