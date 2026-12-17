import { describe, expect, test } from 'vitest'
import type { Scene } from '../scene/schema'
import { approvalBlockers, reviewItems } from './approval'
import { cleanFlat, smallFlat } from './test-scene'

const level = cleanFlat.levels[0]!
const withLevel = (patch: Partial<typeof level>): Scene => ({
  ...cleanFlat,
  levels: [{ ...level, ...patch }],
})
const lowConfidence = { source: 'detected', confidence: 0.59 } as const

describe('approvalBlockers', () => {
  test('a reviewed, calibrated flat has none', () => {
    expect(approvalBlockers(cleanFlat)).toEqual([])
  })

  test('scale_not_calibrated when the calibration is assumed', () => {
    const plan = cleanFlat.plan!
    const scene: Scene = {
      ...cleanFlat,
      plan: {
        ...plan,
        calibration: { ...plan.calibration, method: 'assumed', prov: { source: 'default' } },
      },
    }
    expect(approvalBlockers(scene)).toEqual([
      { path: '/plan/calibration/method', code: 'scale_not_calibrated' },
    ])
  })

  test('a scene without plan is not an uncalibrated one', () => {
    expect(approvalBlockers({ ...cleanFlat, plan: null })).toEqual([])
  })

  test('photo_unassigned for each photo without a room', () => {
    const photos = cleanFlat.photos.map((p, i) => (i === 1 ? { ...p, roomId: null } : p))
    expect(approvalBlockers({ ...cleanFlat, photos })).toEqual([
      { path: '/photos/1/roomId', code: 'photo_unassigned' },
    ])
  })

  test('no_rooms when the level has none', () => {
    const scene = { ...withLevel({ rooms: [] }), photos: [] }
    expect(approvalBlockers(scene)).toEqual([{ path: '/levels/0/rooms', code: 'no_rooms' }])
  })

  test('low_confidence below 0.6 only, in the backend order', () => {
    const rooms = level.rooms.map((r, i) =>
      i === 0
        ? { ...r, prov: lowConfidence, labelProv: { source: 'estimated', confidence: 0.6 } }
        : r,
    ) as typeof level.rooms
    const walls = level.walls.map((w, i) =>
      i === 2
        ? { ...w, prov: lowConfidence, openings: [{ ...w.openings[0]!, prov: lowConfidence }] }
        : w,
    ) as typeof level.walls
    const found = approvalBlockers(withLevel({ rooms, walls })).map((i) => i.path)
    expect(found).toEqual([
      '/levels/0/walls/2/prov',
      '/levels/0/walls/2/openings/0/prov',
      '/levels/0/rooms/0/prov',
    ])
  })
})

describe('reviewItems', () => {
  test('is worked out once per scene, however many places ask', () => {
    expect(reviewItems(smallFlat)).toBe(reviewItems(smallFlat))
    expect(reviewItems({ ...smallFlat })).not.toBe(reviewItems(smallFlat))
  })

  test('is empty when everything is confirmed', () => {
    expect(reviewItems(cleanFlat)).toEqual([])
  })

  test('walks every prov of the scene: plan, level, photos, tour, materials', () => {
    const scene: Scene = {
      ...cleanFlat,
      plan: {
        ...cleanFlat.plan!,
        calibration: {
          ...cleanFlat.plan!.calibration,
          prov: { source: 'estimated', confidence: 0.1 },
        },
      },
      levels: [{ ...level, heightProv: lowConfidence }],
      materials: [{ ...cleanFlat.materials[0]!, prov: lowConfidence }],
      photos: [
        {
          ...cleanFlat.photos[0]!,
          assignmentProv: lowConfidence,
          pose: { position: [1, 1], yawDeg: 0, prov: lowConfidence },
        },
      ],
      tour: { start: { ...cleanFlat.tour.start, prov: lowConfidence } },
    }
    expect(reviewItems(scene).map((i) => i.path)).toEqual([
      '/plan/calibration/prov',
      '/levels/0/heightProv',
      '/materials/0/prov',
      '/photos/0/assignmentProv',
      '/photos/0/pose/prov',
      '/tour/start/prov',
    ])
  })

  test('skips data a person already confirmed', () => {
    const walls = level.walls.map((w, i) => (i === 0 ? { ...w, prov: { source: 'user' } } : w))
    expect(reviewItems(withLevel({ walls: walls as typeof level.walls }))).toEqual([])
  })
})

describe('the unreviewed small flat', () => {
  test('lists exactly the data under 0.6; 0.6 itself is reviewed enough', () => {
    expect(reviewItems(smallFlat).map((i) => i.path)).toEqual([
      '/levels/0/walls/2/openings/1/prov',
      '/levels/0/rooms/1/labelProv',
      '/photos/0/pose/prov',
      '/photos/2/assignmentProv',
    ])
    expect(approvalBlockers(smallFlat)).toHaveLength(4)
  })
})
