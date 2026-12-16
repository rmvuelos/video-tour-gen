import { describe, expect, test } from 'vitest'
import type { Scene } from '../scene/schema'
import { reviewItems } from './approval'
import { confirmAt } from './confirm'
import { smallFlat } from './test-scene'

const USER = { source: 'user' }
const level = (s: Scene) => s.levels[0]!

describe('confirmAt', () => {
  test('confirming every item to review leaves nothing to review', () => {
    const done = reviewItems(smallFlat).reduce((s, { path }) => confirmAt(s, path), smallFlat)
    expect(reviewItems(done)).toEqual([])
    expect(reviewItems(smallFlat)).toHaveLength(4)
  })

  test.each([
    ['/plan/calibration/prov', (s: Scene) => s.plan!.calibration.prov],
    ['/levels/0/heightProv', (s: Scene) => level(s).heightProv],
    ['/levels/0/walls/2/prov', (s: Scene) => level(s).walls[2]!.prov],
    ['/levels/0/walls/2/openings/1/prov', (s: Scene) => level(s).walls[2]!.openings[1]!.prov],
    ['/levels/0/rooms/1/prov', (s: Scene) => level(s).rooms[1]!.prov],
    ['/levels/0/rooms/1/labelProv', (s: Scene) => level(s).rooms[1]!.labelProv],
    ['/materials/0/prov', (s: Scene) => s.materials[0]!.prov],
    ['/photos/2/assignmentProv', (s: Scene) => s.photos[2]!.assignmentProv],
    ['/photos/0/pose/prov', (s: Scene) => s.photos[0]!.pose!.prov],
    ['/tour/start/prov', (s: Scene) => s.tour.start.prov],
  ])('%s becomes user and nothing else changes', (path, read) => {
    const next = confirmAt(smallFlat, path)
    expect(read(next)).toEqual(USER)
    expect(read(smallFlat)).not.toEqual(USER)
  })

  test('leaves other paths, bad indexes and confirmed data alone', () => {
    for (const path of [
      '/levels/0/walls/0/a',
      '/levels/0/walls/99/prov',
      '/nope/prov',
      '/photos/9/pose/prov',
      '',
    ]) {
      expect(confirmAt(smallFlat, path)).toBe(smallFlat)
    }
    const once = confirmAt(smallFlat, '/levels/0/walls/2/prov')
    expect(confirmAt(once, '/levels/0/walls/2/prov')).toBe(once)
  })

  test('a photo without pose has no pose prov to confirm', () => {
    expect(confirmAt(smallFlat, '/photos/1/pose/prov')).toBe(smallFlat)
  })

  test('an assumed calibration cannot be confirmed: the backend only accepts default for it', () => {
    const plan = smallFlat.plan!
    const assumed: Scene = {
      ...smallFlat,
      plan: {
        ...plan,
        calibration: { ...plan.calibration, method: 'assumed', prov: { source: 'default' } },
      },
    }
    expect(confirmAt(assumed, '/plan/calibration/prov')).toBe(assumed)
    expect(confirmAt({ ...smallFlat, plan: null }, '/plan/calibration/prov').plan).toBeNull()
  })
})
