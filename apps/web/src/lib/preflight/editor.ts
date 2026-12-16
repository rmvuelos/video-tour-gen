// Pure, immutable state of the pre-flight editor: the draft scene plus undo/redo and the selection.
// Everything the person touches becomes prov `user`. The reducer is pure and does not validate ranges: the
// server answers 422 on save and the UI shows the issues. New ids travel in the action; build
// those actions with `actions`.
import { normalizeYaw, rescale } from '../scene/geometry'
import {
  Scene as SceneSchema,
  type Calibration,
  type Level,
  type Opening,
  type Point,
  type Room,
  type Scene,
  type Wall,
} from '../scene/schema'

export const HISTORY_LIMIT = 100

type Selection = {
  kind: 'wall' | 'opening' | 'room' | 'photo' | 'start'
  id: string
} | null

export type EditorState = {
  scene: Scene
  past: Scene[]
  future: Scene[]
  selection: Selection
}

type OpeningPatch = Partial<Pick<Opening, 'type' | 'offsetM' | 'widthM' | 'heightM' | 'sillM'>>
type RoomPatch = Partial<Pick<Room, 'name' | 'type' | 'polygon' | 'floorMaterialId'>>

export type EditorAction =
  | { type: 'addWall'; id: string; a: Point; b: Point; thicknessM: number }
  | { type: 'moveWallEnd'; id: string; end: 'a' | 'b'; to: Point }
  | { type: 'updateWall'; id: string; patch: Partial<Pick<Wall, 'thicknessM' | 'heightM'>> }
  | { type: 'deleteWall'; id: string }
  | { type: 'addOpening'; id: string; wallId: string; kind: Opening['type']; offsetM: number }
  | { type: 'updateOpening'; id: string; patch: OpeningPatch }
  | { type: 'deleteOpening'; id: string }
  | { type: 'addRoom'; id: string; polygon: Point[]; name?: string; roomType?: Room['type'] }
  | { type: 'updateRoom'; id: string; patch: RoomPatch }
  | { type: 'deleteRoom'; id: string }
  | { type: 'setCalibration'; calibration: Calibration }
  | { type: 'confirm'; path: string }
  | { type: 'assignPhoto'; fileId: string; roomId: string | null }
  | { type: 'setTourStart'; position: Point; yawDeg: number }
  | { type: 'setMaterialColor'; id: string; colorHex: string }
  | { type: 'select'; selection: Selection }
  | { type: 'undo' }
  | { type: 'redo' }

const USER = { source: 'user' } as const
const DEFAULT_SIZE = {
  door: { widthM: 0.8, heightM: 2.1, sillM: 0 },
  window: { widthM: 1.2, heightM: 1.2, sillM: 0.9 },
  opening: { widthM: 0.8, heightM: 2.1, sillM: 0 },
} as const

function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  // not a secure context: ids only need to be unique, not secret
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16)
    return (c === 'x' ? n : (n & 0x3) | 0x8).toString(16)
  })
}

/** Builders for the creating actions: the id is made here so the reducer stays pure. */
export const actions = {
  addWall: (a: Point, b: Point, thicknessM: number, id = `wall_${randomUuid()}`) =>
    ({ type: 'addWall', id, a, b, thicknessM }) as const,
  addOpening: (
    wallId: string,
    kind: Opening['type'],
    offsetM: number,
    id = `opening_${randomUuid()}`,
  ) => ({ type: 'addOpening', id, wallId, kind, offsetM }) as const,
  addRoom: (
    polygon: Point[],
    options: { name?: string; roomType?: Room['type'] } = {},
    id = `room_${randomUuid()}`,
  ) =>
    ({
      type: 'addRoom',
      id,
      polygon,
      name: options.name ?? '',
      roomType: options.roomType ?? 'other',
    }) as const,
}

export const initEditor = (scene: Scene): EditorState => ({
  scene,
  past: [],
  future: [],
  selection: null,
})

const level = (scene: Scene): Level => scene.levels[0]!
const withLevel = (scene: Scene, patch: Partial<Level>): Scene => ({
  ...scene,
  levels: [{ ...level(scene), ...patch }],
})
const mapWalls = (scene: Scene, fn: (wall: Wall) => Wall): Scene => {
  const walls = level(scene).walls.map(fn)
  return walls.some((w, i) => w !== level(scene).walls[i]) ? withLevel(scene, { walls }) : scene
}
const mapRooms = (scene: Scene, fn: (room: Room) => Room): Scene => {
  const rooms = level(scene).rooms.map(fn)
  return rooms.some((r, i) => r !== level(scene).rooms[i]) ? withLevel(scene, { rooms }) : scene
}

/** Sets the prov at a JSON pointer to `user`; any other path is left alone. */
function confirmAt(node: unknown, keys: string[]): unknown {
  const [head, ...rest] = keys
  if (head === undefined) return USER
  if (node === null || typeof node !== 'object' || !(head in node)) return node
  const child = (node as Record<string, unknown>)[head]
  const next = confirmAt(child, rest)
  if (next === child) return node
  if (Array.isArray(node)) return node.map((item, i) => (String(i) === head ? next : item))
  return { ...node, [head]: next }
}

function calibrate(scene: Scene, calibration: Calibration): Scene {
  if (!scene.plan) return scene
  const k = calibration.metersPerPx / scene.plan.calibration.metersPerPx
  const scaled = k === 1 ? scene : rescale(scene, k)
  const next = { ...scaled, plan: { ...scene.plan, calibration } }
  // shortcut: a rescale can push points past the schema limits, then it is refused whole.
  return k === 1 || SceneSchema.safeParse(next).success ? next : scene
}

const exists = (scene: Scene, sel: Selection): boolean => {
  if (sel === null || sel.kind === 'start') return true
  const l = level(scene)
  if (sel.kind === 'wall') return l.walls.some((w) => w.id === sel.id)
  if (sel.kind === 'room') return l.rooms.some((r) => r.id === sel.id)
  if (sel.kind === 'photo') return scene.photos.some((p) => p.fileId === sel.id)
  return l.walls.some((w) => w.openings.some((o) => o.id === sel.id))
}

function commit(state: EditorState, scene: Scene, selection: Selection): EditorState {
  const changed = scene !== state.scene && JSON.stringify(scene) !== JSON.stringify(state.scene)
  const kept = exists(scene, selection) ? selection : null
  if (!changed) return { ...state, selection: kept }
  const past = [...state.past, state.scene].slice(-HISTORY_LIMIT)
  return { scene, past, future: [], selection: kept }
}

const edit = (state: EditorState, scene: Scene, selection = state.selection) =>
  commit(state, scene, selection)

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const { scene } = state
  switch (action.type) {
    case 'addWall': {
      const wall: Wall = {
        id: action.id,
        a: action.a,
        b: action.b,
        thicknessM: action.thicknessM,
        prov: USER,
        openings: [],
      }
      const next = withLevel(scene, { walls: [...level(scene).walls, wall] })
      return edit(state, next, { kind: 'wall', id: wall.id })
    }
    case 'moveWallEnd':
      return edit(
        state,
        mapWalls(scene, (w) =>
          w.id === action.id ? { ...w, [action.end]: action.to, prov: USER } : w,
        ),
      )
    case 'updateWall':
      return edit(
        state,
        mapWalls(scene, (w) => (w.id === action.id ? { ...w, ...action.patch, prov: USER } : w)),
      )
    case 'deleteWall':
      return edit(
        state,
        withLevel(scene, { walls: level(scene).walls.filter((w) => w.id !== action.id) }),
      )
    case 'addOpening': {
      const opening: Opening = {
        id: action.id,
        type: action.kind,
        offsetM: action.offsetM,
        ...DEFAULT_SIZE[action.kind],
        prov: USER,
      }
      const next = mapWalls(scene, (w) =>
        w.id === action.wallId ? { ...w, openings: [...w.openings, opening] } : w,
      )
      return edit(
        state,
        next,
        next === scene ? state.selection : { kind: 'opening', id: opening.id },
      )
    }
    case 'updateOpening':
      return edit(
        state,
        mapWalls(scene, (w) =>
          w.openings.some((o) => o.id === action.id)
            ? {
                ...w,
                openings: w.openings.map((o) =>
                  o.id === action.id ? { ...o, ...action.patch, prov: USER } : o,
                ),
              }
            : w,
        ),
      )
    case 'deleteOpening':
      return edit(
        state,
        mapWalls(scene, (w) =>
          w.openings.some((o) => o.id === action.id)
            ? { ...w, openings: w.openings.filter((o) => o.id !== action.id) }
            : w,
        ),
      )
    case 'addRoom': {
      const room: Room = {
        id: action.id,
        polygon: action.polygon,
        prov: USER,
        name: action.name ?? '',
        type: action.roomType ?? 'other',
        labelProv: USER,
      }
      const next = withLevel(scene, { rooms: [...level(scene).rooms, room] })
      return edit(state, next, { kind: 'room', id: room.id })
    }
    case 'updateRoom': {
      const { patch } = action
      const label = 'name' in patch || 'type' in patch
      return edit(
        state,
        mapRooms(scene, (r) =>
          r.id !== action.id
            ? r
            : {
                ...r,
                ...patch,
                ...('polygon' in patch ? { prov: USER } : {}),
                ...(label ? { labelProv: USER } : {}),
              },
        ),
      )
    }
    case 'deleteRoom': {
      const rooms = level(scene).rooms.filter((r) => r.id !== action.id)
      if (rooms.length === level(scene).rooms.length) return state
      const photos = scene.photos.map((p) => (p.roomId === action.id ? { ...p, roomId: null } : p))
      return edit(state, { ...withLevel(scene, { rooms }), photos })
    }
    case 'setCalibration':
      return edit(state, calibrate(scene, action.calibration))
    case 'confirm':
      return edit(
        state,
        /(prov|Prov)$/.test(action.path)
          ? (confirmAt(scene, action.path.split('/').slice(1)) as Scene)
          : scene,
      )
    case 'assignPhoto':
      return edit(state, {
        ...scene,
        photos: scene.photos.map((p) =>
          p.fileId === action.fileId ? { ...p, roomId: action.roomId, assignmentProv: USER } : p,
        ),
      })
    case 'setTourStart': {
      const start = {
        ...scene.tour.start,
        position: action.position,
        yawDeg: normalizeYaw(action.yawDeg),
        prov: USER,
      }
      return edit(state, { ...scene, tour: { start } })
    }
    case 'setMaterialColor':
      return edit(state, {
        ...scene,
        materials: scene.materials.map((m) =>
          m.id === action.id ? { ...m, colorHex: action.colorHex, prov: USER } : m,
        ),
      })
    case 'select':
      return commit(state, scene, action.selection)
    case 'undo': {
      const previous = state.past.at(-1)
      if (!previous) return state
      const kept = exists(previous, state.selection) ? state.selection : null
      return {
        scene: previous,
        past: state.past.slice(0, -1),
        future: [scene, ...state.future],
        selection: kept,
      }
    }
    case 'redo': {
      const [next, ...future] = state.future
      if (!next) return state
      const kept = exists(next, state.selection) ? state.selection : null
      return { scene: next, past: [...state.past, scene], future, selection: kept }
    }
  }
}
