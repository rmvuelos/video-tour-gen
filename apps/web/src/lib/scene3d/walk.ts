import type { Scene, Wall } from '../scene/schema'
import { cameraAt, type StartCamera } from './camera'
import { wallSegments } from './wall-segments'

// Pure first-person movement on the plan (metres, x right, y up). The walker is a circle; the
// walls are rectangles with their thickness, minus the doors and openings.
export const WALK_RADIUS_M = 0.25
export const WALK_SPEED_MPS = 1.4
const TURN_SPEED_RAD_S = Math.PI / 2
// Frame time cap: a long pause (hidden tab) must not become a long jump.
const MAX_FRAME_S = 0.1
// Below the radius, so the centre cannot hop over even the thinnest wall (0.05 m) in one sub-step.
const MAX_SUB_STEP_M = 0.1
const RESOLVE_PASSES = 5
const MIN_WALL_LENGTH_M = 0.001
const EPS = 1e-9

export interface Vec2 {
  x: number
  y: number
}
export interface WalkState extends Vec2 {
  /** Radians, counter-clockwise from +x (same as `tour.start.yawDeg`). */
  yaw: number
}
/** Each axis in [-1, 1]: forward +, strafe right +, turn left +. */
export interface WalkAxes {
  forward: number
  strafe: number
  turn: number
}
/** An oriented rectangle on the plan: centre, unit direction along its length, half sizes. */
export interface Blocker {
  cx: number
  cy: number
  ux: number
  uy: number
  halfLength: number
  halfThickness: number
}

// Doors and leafless openings are not blockers, so the circle passes through. Windows are:
// their whole span blocks, including the part under the sill. Lintels sit above head height.
// shortcut: a door lower than a person, or a high sill on a door, is not modelled.
function wallBlockers(wall: Wall, heightM: number): Blocker[] {
  const [ax, ay] = wall.a
  const length = Math.hypot(wall.b[0] - ax, wall.b[1] - ay)
  if (length < MIN_WALL_LENGTH_M) return []
  const ux = (wall.b[0] - ax) / length
  const uy = (wall.b[1] - ay) / length
  const spans = [
    ...wallSegments(wall, heightM).filter((s) => s.kind === 'solid'),
    ...wall.openings
      .filter((o) => o.type === 'window')
      .map((o) => ({ u0: o.offsetM - o.widthM / 2, u1: o.offsetM + o.widthM / 2 })),
  ]
  return spans.map(({ u0, u1 }) => ({
    cx: ax + (ux * (u0 + u1)) / 2,
    cy: ay + (uy * (u0 + u1)) / 2,
    ux,
    uy,
    halfLength: (u1 - u0) / 2,
    halfThickness: wall.thicknessM / 2,
  }))
}

// shortcut: all levels are merged because the schema allows exactly one; with several, filter by
// level and elevation so another floor's walls do not block.
export function buildColliders(scene: Scene): Blocker[] {
  return scene.levels.flatMap((level) =>
    level.walls.flatMap((wall) => wallBlockers(wall, wall.heightM ?? level.heightM)),
  )
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

// Moves the circle out of the rectangle along the shortest way, which is the contact normal:
// that is what makes a diagonal move slide along the wall instead of sticking to it.
function pushOut(p: Vec2, b: Blocker, radius: number): Vec2 {
  const dx = p.x - b.cx
  const dy = p.y - b.cy
  const u = dx * b.ux + dy * b.uy
  const v = -dx * b.uy + dy * b.ux
  const nu = u - clamp(u, -b.halfLength, b.halfLength)
  const nv = v - clamp(v, -b.halfThickness, b.halfThickness)
  const dist = Math.hypot(nu, nv)
  if (dist >= radius) return p
  let pu: number
  let pv: number
  if (dist > EPS) {
    pu = (nu * (radius - dist)) / dist
    pv = (nv * (radius - dist)) / dist
  } else {
    // The centre is inside the rectangle: leave through the nearest long or short face.
    const toEnd = b.halfLength - Math.abs(u)
    const toFace = b.halfThickness - Math.abs(v)
    pu = toFace <= toEnd ? 0 : (u < 0 ? -1 : 1) * (toEnd + radius)
    pv = toFace <= toEnd ? (v < 0 ? -1 : 1) * (toFace + radius) : 0
  }
  return { x: p.x + pu * b.ux - pv * b.uy, y: p.y + pu * b.uy + pv * b.ux }
}

function resolve(p: Vec2, blockers: readonly Blocker[], radius: number): Vec2 {
  let out = p
  for (let pass = 0; pass < RESOLVE_PASSES; pass++) {
    const before = out
    for (const b of blockers) out = pushOut(out, b, radius)
    if (out === before) break // pushOut returns its input when there is no contact
  }
  return out
}

/** Moves the circle by `delta` in sub-steps no longer than MAX_SUB_STEP_M, resolving each one. */
export function moveCircle(
  from: Vec2,
  delta: Vec2,
  blockers: readonly Blocker[],
  radius: number,
): Vec2 {
  const steps = Math.max(1, Math.ceil(Math.hypot(delta.x, delta.y) / MAX_SUB_STEP_M))
  let p = from
  for (let i = 0; i < steps; i++) {
    p = resolve({ x: p.x + delta.x / steps, y: p.y + delta.y / steps }, blockers, radius)
  }
  return p
}

export function startWalk(scene: Scene, blockers: readonly Blocker[]): WalkState {
  const { position, yawDeg } = scene.tour.start
  const { x, y } = resolve({ x: position[0], y: position[1] }, blockers, WALK_RADIUS_M)
  return { x, y, yaw: (yawDeg * Math.PI) / 180 }
}

// Ray casting; points exactly on an edge go to whichever room is listed first.
const inPolygon = (p: Vec2, polygon: readonly (readonly [number, number])[]) =>
  polygon.reduce((inside, [x1, y1], i) => {
    const [x2, y2] = polygon[(i + 1) % polygon.length]!
    const crosses = y1 > p.y !== y2 > p.y && p.x < ((x2 - x1) * (p.y - y1)) / (y2 - y1) + x1
    return crosses ? !inside : inside
  }, false)

/** Name of the room that contains the point, or null (in a wall, outside the flat). */
export const roomAt = (scene: Scene, p: Vec2): string | null =>
  scene.levels.flatMap((l) => l.rooms).find((r) => inPolygon(p, r.polygon))?.name ?? null

export const walkCamera = ({ x, y, yaw }: WalkState, eyeHeightM: number): StartCamera =>
  cameraAt(x, y, yaw, eyeHeightM)

/** Every key the walk reacts to; the input layer lets all others through. */
export const WALK_KEYS: ReadonlySet<string> = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
])

const held = (keys: ReadonlySet<string>, ...codes: string[]) => codes.some((c) => keys.has(c))
const axis = (plus: boolean, minus: boolean) => Number(plus) - Number(minus)

/** `KeyboardEvent.code` values: layout independent, so WASD works on any keyboard. */
export function axesFromKeys(keys: ReadonlySet<string>): WalkAxes {
  return {
    forward: axis(held(keys, 'KeyW', 'ArrowUp'), held(keys, 'KeyS', 'ArrowDown')),
    strafe: axis(held(keys, 'KeyD'), held(keys, 'KeyA')),
    turn: axis(held(keys, 'KeyQ', 'ArrowLeft'), held(keys, 'KeyE', 'ArrowRight')),
  }
}

const RESUME_FRAME_S = 1 / 60

/** After standing still the delta is the idle time, not a frame: resume with one 60 Hz frame. */
export const frameDt = (deltaSeconds: number, wasMoving: boolean) =>
  wasMoving ? Math.min(deltaSeconds, MAX_FRAME_S) : RESUME_FRAME_S

export function stepWalk(
  state: WalkState,
  { forward, strafe, turn }: WalkAxes,
  dtSeconds: number,
  blockers: readonly Blocker[],
): WalkState {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return state
  const dt = Math.min(dtSeconds, MAX_FRAME_S)
  const yaw = state.yaw + turn * TURN_SPEED_RAD_S * dt
  const norm = Math.max(1, Math.hypot(forward, strafe)) // diagonals are not faster
  const reach = (WALK_SPEED_MPS * dt) / norm
  const delta = {
    x: (Math.cos(yaw) * forward + Math.sin(yaw) * strafe) * reach,
    y: (Math.sin(yaw) * forward - Math.cos(yaw) * strafe) * reach,
  }
  return { ...moveCircle(state, delta, blockers, WALK_RADIUS_M), yaw }
}

export const lookWalk = (state: WalkState, deltaYaw: number): WalkState => ({
  ...state,
  yaw: state.yaw + deltaYaw,
})
