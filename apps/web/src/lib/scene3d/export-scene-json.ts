import type { Scene } from '../scene/schema'

/**
 * The scene as it leaves the app (D-32). Both `scene.json` and the GLB are built from this one
 * result, so the ids in the two files match.
 *
 * - No plan (it carries a `fileId`) and no photos: `plan: null`, `photos: []`.
 * - Every id becomes an alias by document order (`level_1`, `wall_1`, `opening_1`, `room_1`,
 *   `mat_1`...), references included, so no id of ours leaves the app. Running it on its own output
 *   changes nothing.
 */
export function prepareExportScene(scene: Scene): Scene {
  const aliasOf = (prefix: string) => {
    let count = 0
    return () => `${prefix}_${++count}`
  }
  const nextLevel = aliasOf('level')
  const nextWall = aliasOf('wall')
  const nextOpening = aliasOf('opening')
  const nextRoom = aliasOf('room')
  const nextMaterial = aliasOf('mat')

  const materialIds = new Map(scene.materials.map((m) => [m.id, nextMaterial()]))
  const material = (id: string) => materialIds.get(id) ?? id

  return {
    ...scene,
    plan: null,
    photos: [],
    materials: scene.materials.map((m) => ({ ...m, id: material(m.id) })),
    levels: scene.levels.map((level) => {
      const { walls, rooms, ...rest } = level
      return {
        ...rest,
        id: nextLevel(),
        wallMaterialId: material(level.wallMaterialId),
        walls: walls.map((wall) => ({
          ...wall,
          id: nextWall(),
          openings: wall.openings.map((o) => ({ ...o, id: nextOpening() })),
        })),
        rooms: rooms.map(({ floorMaterialId, ...room }) => ({
          ...room,
          id: nextRoom(),
          ...(floorMaterialId === undefined ? {} : { floorMaterialId: material(floorMaterialId) }),
        })),
      }
    }),
  }
}
