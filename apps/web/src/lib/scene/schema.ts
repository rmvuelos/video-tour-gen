// Hand-written mirror of shared/scene/scene.schema.json (0.1.0). The JSON Schema is the source of
// truth; schema.test.ts checks this file against it. Structural rules only: semantic and approval
// rules live in the backend validate_scene().
import { z } from 'zod'

const ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/
const MAX_COORD = 1000
const MAX_PX = 4096

const id = z.string().regex(ID_PATTERN)
const uuid = z.string().regex(UUID_PATTERN)
const coord = z.number().min(-MAX_COORD).max(MAX_COORD)
const point = z.tuple([coord, coord])
const pxCoord = z.number().min(0).max(MAX_PX)
const pxPoint = z.tuple([pxCoord, pxCoord])
const yawDeg = z.number().min(0).lt(360)

const Prov = z
  .strictObject({
    source: z.enum(['detected', 'user', 'estimated', 'default']),
    confidence: z.number().min(0).max(1).optional(),
    method: z.string().min(1).max(64).optional(),
  })
  .superRefine((prov, ctx) => {
    const observedByModel = prov.source === 'detected' || prov.source === 'estimated'
    if (observedByModel && prov.confidence === undefined) {
      ctx.addIssue({ code: 'custom', path: ['confidence'], message: 'confidence is required' })
    }
    if (!observedByModel && prov.confidence !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['confidence'], message: 'confidence is forbidden' })
    }
  })

const Calibration = z
  .strictObject({
    metersPerPx: z.number().gt(0).max(10),
    originPx: pxPoint,
    method: z.enum(['area', 'dimension', 'reference', 'assumed']),
    areaM2: z.number().gt(0).max(100000).optional(),
    areaKind: z.enum(['useful', 'built']).optional(),
    reference: z
      .strictObject({
        aPx: pxPoint,
        bPx: pxPoint,
        lengthM: z.number().gt(0).max(1000),
      })
      .optional(),
    prov: Prov,
  })
  .superRefine((cal, ctx) => {
    const needsReference = cal.method === 'dimension' || cal.method === 'reference'
    if (needsReference && cal.reference === undefined) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'reference is required' })
    }
    if (cal.method === 'area' && cal.areaM2 === undefined) {
      ctx.addIssue({ code: 'custom', path: ['areaM2'], message: 'areaM2 is required' })
    }
  })

const Plan = z.strictObject({
  fileId: uuid,
  widthPx: z.number().int().min(1).max(MAX_PX),
  heightPx: z.number().int().min(1).max(MAX_PX),
  calibration: Calibration,
})

const Opening = z.strictObject({
  id,
  type: z.enum(['door', 'window', 'opening']),
  offsetM: z.number().min(0).max(1000),
  widthM: z.number().gt(0).max(10),
  heightM: z.number().gt(0).max(5),
  sillM: z.number().min(0).max(5),
  prov: Prov,
})

const Wall = z.strictObject({
  id,
  a: point,
  b: point,
  thicknessM: z.number().min(0.05).max(1),
  heightM: z.number().min(2).max(5).optional(),
  prov: Prov,
  openings: z.array(Opening).max(20),
})

export const ROOM_TYPES = [
  'living',
  'kitchen',
  'living_kitchen',
  'bedroom',
  'bathroom',
  'hallway',
  'dining',
  'office',
  'storage',
  'terrace',
  'other',
] as const

const Room = z.strictObject({
  id,
  polygon: z.array(point).min(3).max(200),
  prov: Prov,
  name: z.string().max(60),
  type: z.enum(ROOM_TYPES),
  labelProv: Prov,
  floorMaterialId: id.optional(),
})

const Level = z.strictObject({
  id,
  heightM: z.number().min(2).max(5),
  heightProv: Prov,
  wallMaterialId: id,
  walls: z.array(Wall).max(500),
  rooms: z.array(Room).max(100),
})

const Material = z.strictObject({
  id,
  name: z.string().min(1).max(60),
  colorHex: z.string().regex(COLOR_PATTERN),
  prov: Prov,
})

const Photo = z.strictObject({
  fileId: uuid,
  roomId: id.nullable(),
  assignmentProv: Prov,
  pose: z
    .strictObject({
      position: point,
      yawDeg,
      hfovDeg: z.number().min(10).lt(180).optional(),
      prov: Prov,
    })
    .optional(),
})

const Tour = z.strictObject({
  start: z.strictObject({
    position: point,
    yawDeg,
    eyeHeightM: z.number().min(1).max(2),
    prov: Prov,
  }),
})

export const Scene = z.strictObject({
  schemaVersion: z.literal('0.1.0'),
  plan: Plan.nullable(),
  levels: z.array(Level).length(1),
  materials: z.array(Material).max(50),
  photos: z.array(Photo).max(10),
  tour: Tour,
})

export type Scene = z.infer<typeof Scene>
export type Plan = z.infer<typeof Plan>
export type Calibration = z.infer<typeof Calibration>
export type Level = z.infer<typeof Level>
export type Wall = z.infer<typeof Wall>
export type Opening = z.infer<typeof Opening>
export type Room = z.infer<typeof Room>
export type Material = z.infer<typeof Material>
export type Photo = z.infer<typeof Photo>
export type Prov = z.infer<typeof Prov>
export type Point = z.infer<typeof point>
