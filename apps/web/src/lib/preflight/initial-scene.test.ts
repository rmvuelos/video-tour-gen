import { describe, expect, test } from 'vitest'
import { mToPx } from '../scene/geometry'
import { Scene } from '../scene/schema'
import { approvalBlockers } from './approval'
import { initialScene } from './initial-scene'

const PLAN = '3a1f0c52-7b9e-4d21-8c6a-1e5b9f0d2a10'
const PHOTO = '6f1c2a9e-3b7d-4c1e-9a52-0d8e4b7f1a01'

describe('initialScene', () => {
  test('is a valid scene with the plan, nothing traced and an assumed scale', () => {
    const scene = initialScene({ planFileId: PLAN, widthPx: 2400, heightPx: 1200, photoIds: [] })
    expect(Scene.safeParse(scene).success).toBe(true)
    expect(scene.plan).toMatchObject({ fileId: PLAN, widthPx: 2400, heightPx: 1200 })
    expect(scene.plan?.calibration).toMatchObject({
      method: 'assumed',
      prov: { source: 'default' },
    })
    expect(scene.levels[0]).toMatchObject({ walls: [], rooms: [] })
  })

  test('lists every photo without a room, and approval asks for the scale and a room', () => {
    const scene = initialScene({
      planFileId: PLAN,
      widthPx: 100,
      heightPx: 50,
      photoIds: [PHOTO],
    })
    expect(scene.photos).toEqual([
      { fileId: PHOTO, roomId: null, assignmentProv: { source: 'default' } },
    ])
    expect(approvalBlockers(scene).map((i) => i.code)).toEqual([
      'scale_not_calibrated',
      'photo_unassigned',
      'no_rooms',
    ])
  })

  test('keeps at most the ten photos a scene can hold', () => {
    const photoIds = Array.from({ length: 12 }, (_, i) => PHOTO.replace(/.$/, String(i % 10)))
    const scene = initialScene({ planFileId: PLAN, widthPx: 10, heightPx: 10, photoIds })
    expect(scene.photos).toHaveLength(10)
  })

  test('puts the tour start in the middle of the plan, not on its corner', () => {
    const scene = initialScene({ planFileId: PLAN, widthPx: 2400, heightPx: 1200, photoIds: [] })
    const px = mToPx(scene.tour.start.position, scene.plan!.calibration)
    expect(px[0]).toBeCloseTo(1200)
    expect(px[1]).toBeCloseTo(600)
  })
})
