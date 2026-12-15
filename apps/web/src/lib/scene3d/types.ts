// Minimal local view of the canonical scene (shared/scene/scene.schema.json): only what the 3D
// extrusion reads. TODO: replace with the types inferred from lib/scene/schema.ts (PR 2b).
export type Point = readonly [number, number]

export interface Prov {
  source: string
  confidence?: number
  method?: string
}

export interface OpeningInput {
  id: string
  type: 'door' | 'window' | 'opening'
  offsetM: number
  widthM: number
  heightM: number
  sillM: number
  prov: Prov
}

export interface WallInput {
  id: string
  a: Point
  b: Point
  thicknessM: number
  heightM?: number
  prov: Prov
  openings: readonly OpeningInput[]
}

export interface RoomInput {
  id: string
  polygon: readonly Point[]
  name: string
  type: string
  labelProv: Prov
  floorMaterialId?: string
  prov: Prov
}

export interface LevelInput {
  id: string
  heightM: number
  heightProv: Prov
  wallMaterialId: string
  walls: readonly WallInput[]
  rooms: readonly RoomInput[]
}

export interface MaterialInput {
  id: string
  name: string
  colorHex: string
  prov: Prov
}

export interface SceneInput {
  schemaVersion: string
  levels: readonly LevelInput[]
  materials: readonly MaterialInput[]
  tour: { start: { position: Point; yawDeg: number; eyeHeightM: number; prov: Prov } }
}
