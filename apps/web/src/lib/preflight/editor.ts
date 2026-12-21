// Pure, immutable state of the pre-flight editor: the draft scene plus undo/redo and the selection.
// Everything the person touches becomes prov `user`. The reducer is pure and does not validate ranges: the
// server answers 422 on save and the UI shows the issues. New ids travel in the action; build
// those actions with `actions`.
import { normalizeYaw } from '../scene/geometry'
import {
  type Calibration,
  type Level,
  type Opening,
  type Point,
  type Room,
  type Scene,
  type Wall,
} from '../scene/schema'
import { canRecalibrate } from './calibration'
import { USER, confirmAt } from './confirm'
import { suggestPhotoRooms, type PhotoHints } from './photo-hints'
import { deepEqual, merge } from './same'
import { defaultTourStart, pointInPolygon } from './tour-start'

export const HISTORY_LIMIT = 100

type Selection = {
  kind: 'wall' | 'opening' | 'room' | 'photo' | 'start'
  id: string
} | null

export type EditorState = {
  scene: Scene
  past: Scene[]
  future: Scene[]
  /** The scene when a drag began; edits meanwhile are not undo steps (see endGesture). */
  gesture: Scene | null
  selection: Selection
  /** What the classifier saw in each photo, by file id; rooms that appear get the photos they match. */
  hints: PhotoHints
  /** Read-only (a conflict, an analysis running): only `select` and `setLocked` get through. */
  locked: boolean
}

type OpeningPatch = Partial<Pick<Opening, 'type' | 'offsetM' | 'widthM' | 'heightM' | 'sillM'>>
type RoomPatch = Partial<Pick<Room, 'name' | 'type' | 'polygon' | 'floorMaterialId'>>

export type EditorAction =
  | { type: 'addWall'; id: string; a: Point; b: Point; thicknessM: number }
  | { type: 'moveWallEnd'; id: string; end: 'a' | 'b'; to: Point }
  | { type: 'moveWall'; id: string; a: Point; b: Point }
  | { type: 'setLevelHeight'; heightM: number }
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
  | { type: 'confirmAll'; paths: string[] }
  | { type: 'assignPhoto'; fileId: string; roomId: string | null }
  | { type: 'setTourStart'; position: Point; yawDeg: number }
  | { type: 'setMaterialColor'; id: string; colorHex: string }
  | { type: 'select'; selection: Selection }
  | { type: 'setLocked'; locked: boolean }
  | { type: 'beginGesture' }
  | { type: 'endGesture' }
  | { type: 'cancelGesture' }
  | { type: 'undo' }
  | { type: 'redo' }

const DEFAULT = { source: 'default' } as const
export const DEFAULT_SIZE = {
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

export const initEditor = (scene: Scene, hints: PhotoHints = {}): EditorState => ({
  // idempotent, and it never overrides the person: no history step for it
  scene: suggestPhotoRooms(scene, hints),
  hints,
  past: [],
  future: [],
  gesture: null,
  selection: null,
  locked: false,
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

const exists = (scene: Scene, sel: Selection): boolean => {
  if (sel === null || sel.kind === 'start') return true
  const l = level(scene)
  if (sel.kind === 'wall') return l.walls.some((w) => w.id === sel.id)
  if (sel.kind === 'room') return l.rooms.some((r) => r.id === sel.id)
  if (sel.kind === 'photo') return scene.photos.some((p) => p.fileId === sel.id)
  return l.walls.some((w) => w.openings.some((o) => o.id === sel.id))
}

const pushPast = (past: Scene[], scene: Scene) => [...past, scene].slice(-HISTORY_LIMIT)

function commit(state: EditorState, scene: Scene, selection: Selection): EditorState {
  const kept = exists(scene, selection) ? selection : null
  if (scene === state.scene)
    return deepEqual(kept, state.selection) ? state : { ...state, selection: kept }
  if (state.gesture) return { ...state, scene, selection: kept }
  return { ...state, scene, past: pushPast(state.past, state.scene), future: [], selection: kept }
}

/** Ends the open gesture, if any: its edits become one undo step (none if nothing changed). */
function closeGesture(state: EditorState): EditorState {
  const { gesture, scene } = state
  if (!gesture) return state
  if (deepEqual(gesture, scene)) return { ...state, gesture: null }
  return { ...state, gesture: null, past: pushPast(state.past, gesture), future: [] }
}

const edit = (state: EditorState, scene: Scene, selection = state.selection) =>
  commit(state, scene, selection)

/** An edit of the rooms: the photos that now have exactly one room of their type get it, in the same undo step. */
const editRooms = (state: EditorState, scene: Scene, selection = state.selection) =>
  edit(state, suggestPhotoRooms(scene, state.hints), selection)

/** The tour must start inside a room (the backend rejects it otherwise): put it in the largest. */
function startInsideARoom(scene: Scene): Scene {
  const { rooms } = level(scene)
  const { start } = scene.tour
  if (rooms.some((r) => pointInPolygon(start.position, r.polygon))) return scene
  const position = defaultTourStart(rooms)
  // shortcut: with no room left there is nothing valid to point at; the backend will say so
  if (position === null) return scene
  return { ...scene, tour: { start: { ...start, position, prov: DEFAULT } } }
}

function recalibrated(scene: Scene, calibration: Calibration): Scene {
  const result = canRecalibrate(scene, calibration)
  return result.ok ? result.scene : scene
}

function movedWallEnd(wall: Wall, end: 'a' | 'b', to: Point): Wall {
  return merge(wall, end === 'a' ? { a: to, prov: USER } : { b: to, prov: USER })
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const { scene } = state
  if (state.locked && action.type !== 'select' && action.type !== 'setLocked') return state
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
        mapWalls(scene, (w) => (w.id === action.id ? movedWallEnd(w, action.end, action.to) : w)),
      )
    case 'moveWall':
      return edit(
        state,
        mapWalls(scene, (w) =>
          w.id === action.id ? merge(w, { a: action.a, b: action.b, prov: USER }) : w,
        ),
      )
    case 'setLevelHeight': {
      const next = merge(level(scene), { heightM: action.heightM, heightProv: USER })
      return edit(state, next === level(scene) ? scene : withLevel(scene, next))
    }
    case 'updateWall':
      return edit(
        state,
        mapWalls(scene, (w) =>
          w.id === action.id ? merge(w, { ...action.patch, prov: USER }) : w,
        ),
      )
    case 'deleteWall': {
      const walls = level(scene).walls.filter((w) => w.id !== action.id)
      return edit(
        state,
        walls.length === level(scene).walls.length ? scene : withLevel(scene, { walls }),
      )
    }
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
        mapWalls(scene, (w) => {
          const openings = w.openings.map((o) =>
            o.id === action.id ? merge(o, { ...action.patch, prov: USER }) : o,
          )
          return openings.some((o, i) => o !== w.openings[i]) ? { ...w, openings } : w
        }),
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
      return editRooms(state, startInsideARoom(next), { kind: 'room', id: room.id })
    }
    case 'updateRoom': {
      const { patch } = action
      const label = 'name' in patch || 'type' in patch
      const stamp = {
        ...('polygon' in patch ? { prov: USER } : {}),
        ...(label ? { labelProv: USER } : {}),
      }
      const before = level(scene).rooms.find((r) => r.id === action.id)
      const retyped = patch.type !== undefined && before?.type !== patch.type
      const next = mapRooms(scene, (r) =>
        r.id === action.id ? merge(r, { ...patch, ...stamp }) : r,
      )
      const moved = next !== scene && 'polygon' in patch ? startInsideARoom(next) : next
      return retyped ? editRooms(state, moved) : edit(state, moved)
    }
    case 'deleteRoom': {
      const rooms = level(scene).rooms.filter((r) => r.id !== action.id)
      if (rooms.length === level(scene).rooms.length) return state
      // a photo the person put there is left as their decision, «No room»; any other can be suggested again
      const photos = scene.photos.map((p) =>
        p.roomId !== action.id
          ? p
          : {
              ...p,
              roomId: null,
              assignmentProv: p.assignmentProv.source === 'user' ? USER : DEFAULT,
            },
      )
      return editRooms(state, startInsideARoom({ ...withLevel(scene, { rooms }), photos }))
    }
    case 'setCalibration':
      return edit(state, recalibrated(scene, action.calibration))
    case 'confirm':
      return edit(state, confirmAt(scene, action.path))
    case 'confirmAll':
      return edit(
        state,
        action.paths.reduce((acc, path) => confirmAt(acc, path), scene),
      )
    case 'assignPhoto': {
      if (action.roomId !== null && !level(scene).rooms.some((r) => r.id === action.roomId))
        return state
      const photos = scene.photos.map((p) =>
        p.fileId === action.fileId ? merge(p, { roomId: action.roomId, assignmentProv: USER }) : p,
      )
      return edit(
        state,
        photos.some((p, i) => p !== scene.photos[i]) ? { ...scene, photos } : scene,
      )
    }
    case 'setTourStart': {
      const start = merge(scene.tour.start, {
        position: action.position,
        yawDeg: normalizeYaw(action.yawDeg),
        prov: USER,
      })
      return edit(state, start === scene.tour.start ? scene : { ...scene, tour: { start } })
    }
    case 'setMaterialColor': {
      const materials = scene.materials.map((m) =>
        m.id === action.id ? merge(m, { colorHex: action.colorHex, prov: USER }) : m,
      )
      return edit(
        state,
        materials.some((m, i) => m !== scene.materials[i]) ? { ...scene, materials } : scene,
      )
    }
    case 'setLocked':
      return state.locked === action.locked ? state : { ...state, locked: action.locked }
    case 'select':
      // picking something else ends a drag in progress: it stays one undo step
      return commit(closeGesture(state), scene, action.selection)
    case 'beginGesture':
      return { ...closeGesture(state), gesture: scene }
    case 'endGesture':
      return closeGesture(state)
    case 'cancelGesture': {
      const { gesture } = state
      if (!gesture) return state
      // pointercancel, lost focus, unmount: back to where the drag began, no history step
      const selection = exists(gesture, state.selection) ? state.selection : null
      return { ...state, scene: gesture, gesture: null, selection }
    }
    case 'undo': {
      const previous = state.past.at(-1)
      if (!previous || state.gesture) return state
      const selection = exists(previous, state.selection) ? state.selection : null
      return {
        ...state,
        scene: previous,
        past: state.past.slice(0, -1),
        future: [scene, ...state.future],
        selection,
      }
    }
    case 'redo': {
      const [next, ...future] = state.future
      if (!next || state.gesture) return state
      const selection = exists(next, state.selection) ? state.selection : null
      return { ...state, scene: next, past: pushPast(state.past, scene), future, selection }
    }
  }
}
