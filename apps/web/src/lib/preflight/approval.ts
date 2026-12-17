// Mirror of approval_issues() in services/backend/app/scene/validation.py (D-30): same codes, same
// order, same JSON-pointer paths. The server stays the authority; this only explains in advance.
import type { Prov, Scene } from '../scene/schema'

export type ApprovalIssue = {
  path: string
  code: 'scale_not_calibrated' | 'photo_unassigned' | 'no_rooms' | 'low_confidence'
}

export const REVIEW_BELOW = 0.6
const LEVEL = '/levels/0'

function provEntries(scene: Scene): [string, Prov][] {
  const level = scene.levels[0]!
  const out: [string, Prov][] = []
  if (scene.plan) out.push(['/plan/calibration/prov', scene.plan.calibration.prov])
  out.push([`${LEVEL}/heightProv`, level.heightProv])
  level.walls.forEach((wall, w) => {
    out.push([`${LEVEL}/walls/${w}/prov`, wall.prov])
    wall.openings.forEach((o, i) => out.push([`${LEVEL}/walls/${w}/openings/${i}/prov`, o.prov]))
  })
  level.rooms.forEach((room, r) => {
    out.push(
      [`${LEVEL}/rooms/${r}/prov`, room.prov],
      [`${LEVEL}/rooms/${r}/labelProv`, room.labelProv],
    )
  })
  scene.materials.forEach((m, i) => out.push([`/materials/${i}/prov`, m.prov]))
  scene.photos.forEach((photo, p) => {
    out.push([`/photos/${p}/assignmentProv`, photo.assignmentProv])
    if (photo.pose) out.push([`/photos/${p}/pose/prov`, photo.pose.prov])
  })
  out.push(['/tour/start/prov', scene.tour.start.prov])
  return out
}

// the list, the row and the chip ask for it on every render: a scene is not edited, so once is enough
const reviewed = new WeakMap<Scene, ApprovalIssue[]>()

/** Data a model read with confidence below 0.6 that nobody confirmed yet. */
export function reviewItems(scene: Scene): ApprovalIssue[] {
  const known = reviewed.get(scene)
  if (known) return known
  const items = reviewOf(scene)
  reviewed.set(scene, items)
  return items
}

function reviewOf(scene: Scene): ApprovalIssue[] {
  return provEntries(scene)
    .filter(
      ([, prov]) =>
        (prov.source === 'detected' || prov.source === 'estimated') &&
        prov.confidence !== undefined &&
        prov.confidence < REVIEW_BELOW,
    )
    .map(([path]) => ({ path, code: 'low_confidence' }))
}

export function approvalBlockers(scene: Scene): ApprovalIssue[] {
  const out: ApprovalIssue[] = []
  if (scene.plan?.calibration.method === 'assumed') {
    out.push({ path: '/plan/calibration/method', code: 'scale_not_calibrated' })
  }
  scene.photos.forEach((photo, i) => {
    if (photo.roomId === null) out.push({ path: `/photos/${i}/roomId`, code: 'photo_unassigned' })
  })
  if (scene.levels[0]!.rooms.length === 0) out.push({ path: `${LEVEL}/rooms`, code: 'no_rooms' })
  return [...out, ...reviewItems(scene)]
}
