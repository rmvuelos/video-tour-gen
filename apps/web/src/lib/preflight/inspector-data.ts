// What the inspector shows, as plain text computed from the scene: no React.
import { polygonArea } from '../scene/geometry'
import { roomDisplayName } from '../scene/room-name'
import type { Point, Prov, Scene } from '../scene/schema'
import type { EditorState } from './editor'
import { centroid } from './tour-start'

export type Selection = EditorState['selection']

const m = (n: number) => `${n.toFixed(2)} m`
const unsnake = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')
const TYPE_NAME = { door: 'Door', window: 'Window', opening: 'Opening' } as const
const AREA_TOLERANCE = 0.1 // D-29: more than 10 % off the declared area is worth a warning

export function scaleSummary(scene: Scene): { set: boolean; text: string } {
  const calibration = scene.plan?.calibration
  if (!calibration || calibration.method === 'assumed') return { set: false, text: 'Set it' }
  const px = Math.round(1 / calibration.metersPerPx)
  return { set: true, text: `1 m = ${px} px · from ${calibration.method}` }
}

/** The rooms added up against the declared area (D-29), which arrives from the project. */
export function areaSummary(
  scene: Scene,
  declaredM2: number | undefined,
): { text: string; warn: boolean } {
  const sum = scene.levels[0]!.rooms.reduce((total, r) => total + polygonArea(r.polygon), 0)
  const own = `${sum.toFixed(1)} m²`
  if (declaredM2 === undefined) return { text: own, warn: false }
  const kind = scene.plan?.calibration.areaKind === 'built' ? 'built' : 'usable'
  return {
    text: `${own} of ${declaredM2} m² (${kind})`,
    warn: Math.abs(sum - declaredM2) > AREA_TOLERANCE * declaredM2,
  }
}

export function photosSummary(scene: Scene): { assigned: number; total: number } {
  return {
    assigned: scene.photos.filter((p) => p.roomId !== null).length,
    total: scene.photos.length,
  }
}

const PATHS: [RegExp, (scene: Scene, n: number[]) => string | undefined][] = [
  [/^\/plan\/calibration\/prov$/, () => 'Scale'],
  [/^\/levels\/0\/heightProv$/, () => 'Wall height'],
  [
    /^\/levels\/0\/walls\/(\d+)\/prov$/,
    (s, [w]) => (s.levels[0]!.walls[w!] ? `Wall ${w! + 1}` : undefined),
  ],
  [
    /^\/levels\/0\/walls\/(\d+)\/openings\/(\d+)\/prov$/,
    (s, [w, o]) => {
      const opening = s.levels[0]!.walls[w!]?.openings[o!]
      return opening && `${TYPE_NAME[opening.type]} on wall ${w! + 1}`
    },
  ],
  [/^\/levels\/0\/rooms\/(\d+)\/prov$/, (s, [r]) => roomName(s, r!, 'Room ')],
  [/^\/levels\/0\/rooms\/(\d+)\/labelProv$/, (s, [r]) => roomName(s, r!, 'Name of room ')],
  [/^\/materials\/(\d+)\/prov$/, (s, [i]) => `Material ${s.materials[i!]?.name}`],
  [/^\/photos\/(\d+)\/assignmentProv$/, (_s, [p]) => `Room of photo ${p! + 1}`],
  [/^\/photos\/(\d+)\/pose\/prov$/, (_s, [p]) => `Position of photo ${p! + 1}`],
  [/^\/tour\/start\/prov$/, () => 'Tour start'],
]

function roomName(scene: Scene, index: number, prefix: string): string | undefined {
  const room = scene.levels[0]!.rooms[index]
  if (!room) return undefined
  const name = roomDisplayName(scene.levels[0]!.rooms, index)
  // "Room Room 3" reads badly: an unnamed `other` room is already "Room N"
  return room.name === '' && name.startsWith(prefix.trim()) ? name : `${prefix}${name}`
}

/** A person's name for a provenance path (the ones `reviewItems` reports). */
export function describePath(scene: Scene, path: string): string {
  for (const [pattern, name] of PATHS) {
    const match = pattern.exec(path)
    if (!match) continue
    const label = name(scene, match.slice(1).map(Number))
    if (label !== undefined) return label
  }
  return path
}

export type Location = { selection: NonNullable<Selection>; point: Point | null }

const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

/** What to select and where to look (metres) for a provenance path; null if it has no place. */
export function locate(scene: Scene, path: string): Location | null {
  const level = scene.levels[0]!
  let match: RegExpExecArray | null
  if ((match = /^\/levels\/0\/walls\/(\d+)\/prov$/.exec(path))) {
    const wall = level.walls[Number(match[1])]
    if (!wall) return null
    return { selection: { kind: 'wall', id: wall.id }, point: midpoint(wall.a, wall.b) }
  }
  if ((match = /^\/levels\/0\/walls\/(\d+)\/openings\/(\d+)\/prov$/.exec(path))) {
    const wall = level.walls[Number(match[1])]
    const opening = wall?.openings[Number(match[2])]
    if (!wall || !opening) return null
    const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])
    const t = length === 0 ? 0 : opening.offsetM / length
    const point: Point = [
      wall.a[0] + (wall.b[0] - wall.a[0]) * t,
      wall.a[1] + (wall.b[1] - wall.a[1]) * t,
    ]
    return { selection: { kind: 'opening', id: opening.id }, point }
  }
  if ((match = /^\/levels\/0\/rooms\/(\d+)\/(?:prov|labelProv)$/.exec(path))) {
    const room = level.rooms[Number(match[1])]
    if (!room) return null
    return { selection: { kind: 'room', id: room.id }, point: centroid(room.polygon) }
  }
  if ((match = /^\/photos\/(\d+)\/(?:assignmentProv|pose\/prov)$/.exec(path))) {
    const photo = scene.photos[Number(match[1])]
    if (!photo) return null
    return {
      selection: { kind: 'photo', id: photo.fileId },
      point: photo.pose?.position ?? null,
    }
  }
  if (path === '/tour/start/prov') {
    return { selection: { kind: 'start', id: 'start' }, point: scene.tour.start.position }
  }
  return null
}

export function sourceText(prov: Prov): string {
  if (prov.source === 'user') return 'Confirmed by you'
  if (prov.source === 'default') return 'Default value'
  const kind = prov.source === 'detected' ? 'Detected' : 'Estimated'
  return `${kind}, ${Math.round((prov.confidence ?? 0) * 100)} % sure`
}

export type Details = { title: string; rows: [string, string][] }

/** The read-only data of the selected element; null when nothing (or nothing that exists). */
export function describeSelection(scene: Scene, selection: Selection): Details | null {
  if (selection === null) return null
  const level = scene.levels[0]!
  if (selection.kind === 'wall') {
    const wall = level.walls.find((w) => w.id === selection.id)
    if (!wall) return null
    return {
      title: 'Wall',
      rows: [
        ['Length', m(Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]))],
        ['Thickness', m(wall.thicknessM)],
        ['Height', m(wall.heightM ?? level.heightM)],
        ['Source', sourceText(wall.prov)],
      ],
    }
  }
  if (selection.kind === 'opening') {
    const opening = level.walls.flatMap((w) => w.openings).find((o) => o.id === selection.id)
    if (!opening) return null
    const type = TYPE_NAME[opening.type]
    return {
      title: type,
      rows: [
        ['Type', type],
        ['Width', m(opening.widthM)],
        ['Height', m(opening.heightM)],
        ['Sill', m(opening.sillM)],
        ['Offset from wall start', m(opening.offsetM)],
        ['Source', sourceText(opening.prov)],
      ],
    }
  }
  if (selection.kind === 'room') {
    const room = level.rooms.find((r) => r.id === selection.id)
    if (!room) return null
    const floor = scene.materials.find((x) => x.id === room.floorMaterialId)
    return {
      title: 'Room',
      rows: [
        ['Name', roomDisplayName(level.rooms, level.rooms.indexOf(room))],
        ['Type', unsnake(room.type)],
        ['Area', `${polygonArea(room.polygon).toFixed(1)} m²`],
        ['Floor', floor?.name ?? 'None'],
        ['Source', sourceText(room.prov)],
      ],
    }
  }
  if (selection.kind === 'photo') {
    const index = scene.photos.findIndex((p) => p.fileId === selection.id)
    const photo = scene.photos[index]
    if (!photo) return null
    const room = level.rooms.find((r) => r.id === photo.roomId)
    const rows: [string, string][] = [['Room', room?.name || 'None']]
    if (photo.pose) rows.push(['Direction', `${photo.pose.yawDeg}°`])
    rows.push(['Source', sourceText(photo.assignmentProv)])
    return { title: `Photo ${index + 1}`, rows }
  }
  const { start } = scene.tour
  return {
    title: 'Tour start',
    rows: [
      ['Direction', `${start.yawDeg}°`],
      ['Eye height', m(start.eyeHeightM)],
      ['Source', sourceText(start.prov)],
    ],
  }
}
