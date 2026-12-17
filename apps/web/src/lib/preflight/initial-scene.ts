// The draft a project starts with when nothing analysed it (phase B): the plan, an assumed scale
// and every photo without a room. The first save of it is the PUT with revision 0.
import type { Prov, Scene } from '../scene/schema'
import { DEFAULT_METERS_PER_PX } from './plan-draw'

const DEFAULT: Prov = { source: 'default' }
const MAX_PHOTOS = 10 // what a scene holds

export function initialScene(input: {
  planFileId: string
  widthPx: number
  heightPx: number
  photoIds: readonly string[]
}): Scene {
  const { planFileId, widthPx, heightPx, photoIds } = input
  return {
    schemaVersion: '0.1.0',
    plan: {
      fileId: planFileId,
      widthPx,
      heightPx,
      calibration: {
        metersPerPx: DEFAULT_METERS_PER_PX,
        originPx: [0, heightPx],
        method: 'assumed',
        prov: DEFAULT,
      },
    },
    levels: [
      {
        id: 'lvl_0',
        heightM: 2.5,
        heightProv: DEFAULT,
        wallMaterialId: 'mat_wall',
        walls: [],
        rooms: [],
      },
    ],
    materials: [{ id: 'mat_wall', name: 'Wall', colorHex: '#F2EFEA', prov: DEFAULT }],
    photos: photoIds
      .slice(0, MAX_PHOTOS)
      .map((fileId) => ({ fileId, roomId: null, assignmentProv: DEFAULT })),
    // the middle of the plan: at the origin the arrow would sit on the corner, off the drawing
    tour: {
      start: {
        position: [(widthPx * DEFAULT_METERS_PER_PX) / 2, (heightPx * DEFAULT_METERS_PER_PX) / 2],
        yawDeg: 0,
        eyeHeightM: 1.6,
        prov: DEFAULT,
      },
    },
  }
}
