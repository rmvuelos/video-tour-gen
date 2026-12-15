import { BoxGeometry, Matrix4, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { linearColor, type LinearRgb } from './color'
import { startCamera, type StartCamera } from './camera'
import { polygonAreaM2, roomFloorGeometry } from './room-floor'
import type { LevelInput, OpeningInput, Prov, SceneInput, WallInput } from './types'
import { wallSegments } from './wall-segments'

const FALLBACK_COLOR = linearColor('#CCCCCC')

interface WallNode {
  name: string
  geometry: BufferGeometry
  color: LinearRgb
  extras: { vtg: { thicknessM: number; heightM: number; prov: Prov } }
}

interface RoomNode {
  name: string
  geometry: BufferGeometry
  color: LinearRgb
  extras: { vtg: { name: string; type: string; areaM2: number; prov: Prov; labelProv: Prov } }
}

interface OpeningNode {
  name: string
  /** Centre of the opening, in glTF axes. */
  position: readonly [number, number, number]
  /** Rotation about +Y so the node's local X runs along the wall axis. */
  rotationY: number
  extras: {
    vtg: Pick<OpeningInput, 'type' | 'offsetM' | 'widthM' | 'heightM' | 'sillM' | 'prov'>
  }
}

export interface SceneGeometry {
  walls: WallNode[]
  rooms: RoomNode[]
  openings: OpeningNode[]
  camera: StartCamera
}

/** Deterministic extrusion of the canonical scene (2D, metres) into glTF axes: X=x, Y=up, Z=-y. */
export function buildSceneGeometry(scene: SceneInput): SceneGeometry {
  const colorOf = (id: string | undefined): LinearRgb => {
    const material = scene.materials.find((m) => m.id === id)
    return material ? linearColor(material.colorHex) : FALLBACK_COLOR
  }
  const levels = scene.levels
  return {
    walls: levels.flatMap((l) =>
      l.walls.flatMap((w) => buildWall(w, l, colorOf(l.wallMaterialId))),
    ),
    rooms: levels.flatMap((l) =>
      l.rooms.map((r) => ({
        name: `room:${r.id}`,
        geometry: roomFloorGeometry(r.polygon),
        color: colorOf(r.floorMaterialId),
        extras: {
          vtg: {
            name: r.name,
            type: r.type,
            areaM2: polygonAreaM2(r.polygon),
            prov: r.prov,
            labelProv: r.labelProv,
          },
        },
      })),
    ),
    openings: levels.flatMap((l) =>
      l.walls.filter(hasLength).flatMap((w) => w.openings.map((o) => buildOpening(w, o))),
    ),
    camera: startCamera(scene.tour.start),
  }
}

const MIN_LENGTH_M = 0.001
const hasLength = (wall: WallInput) =>
  Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]) > MIN_LENGTH_M

function axis(wall: WallInput) {
  const [ax, ay] = wall.a
  const length = Math.hypot(wall.b[0] - ax, wall.b[1] - ay)
  return { ax, ay, dx: (wall.b[0] - ax) / length, dy: (wall.b[1] - ay) / length }
}

// Skips (returns []) walls with no length or fully covered by openings: nothing to draw.
function buildWall(wall: WallInput, level: LevelInput, color: LinearRgb): WallNode[] {
  if (!hasLength(wall)) return []
  const heightM = wall.heightM ?? level.heightM
  const { ax, ay, dx, dy } = axis(wall)
  const yaw = Math.atan2(dy, dx) // rotation about +Y that takes +X onto the wall direction (dx, 0, -dy)
  const segments = wallSegments(wall, heightM)
  if (segments.length === 0) return []
  const boxes = segments.map((s) => {
    const u = (s.u0 + s.u1) / 2
    const box = new BoxGeometry(s.u1 - s.u0, s.y1 - s.y0, wall.thicknessM)
    return box.applyMatrix4(
      new Matrix4()
        .makeTranslation(ax + dx * u, (s.y0 + s.y1) / 2, -(ay + dy * u))
        .multiply(new Matrix4().makeRotationY(yaw)),
    )
  })
  // Groups keep one range per piece, which the tests read; a single material ignores them.
  const geometry = mergeGeometries(boxes, true)
  boxes.forEach((b) => b.dispose())
  return [
    {
      name: `wall:${wall.id}`,
      geometry,
      color,
      extras: { vtg: { thicknessM: wall.thicknessM, heightM, prov: wall.prov } },
    },
  ]
}

function buildOpening(wall: WallInput, o: OpeningInput): OpeningNode {
  const { ax, ay, dx, dy } = axis(wall)
  const { id, ...vtg } = o
  return {
    name: `opening:${id}`,
    position: [ax + dx * o.offsetM, o.sillM + o.heightM / 2, -(ay + dy * o.offsetM)],
    rotationY: Math.atan2(dy, dx),
    extras: { vtg },
  }
}
