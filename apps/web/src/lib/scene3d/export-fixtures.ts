// Test helper: small-flat with production-style ids (`<prefix>_<uuid4>`) instead of readable ones.
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { Scene } from '../scene/schema'

const uuidFor = (n: number) => `4f2a9c1e-7b3d-4e5a-8c61-${String(n).padStart(12, '0')}`

export const smallFlat = Scene.parse(fixture)

/** Every id of the scene, in document order. */
export function sceneIds(scene: Scene): string[] {
  const level = scene.levels[0]!
  return [
    level.id,
    ...scene.materials.map((m) => m.id),
    ...level.walls.flatMap((w) => [w.id, ...w.openings.map((o) => o.id)]),
    ...level.rooms.map((r) => r.id),
  ]
}

export const originalIds = sceneIds(smallFlat)

/** The same scene with every id replaced by `<old prefix>_<uuid4>`. */
export function withUuidIds(scene: Scene): Scene {
  let text = JSON.stringify(scene)
  sceneIds(scene).forEach((id, n) => {
    text = text.replaceAll(`"${id}"`, `"${id.split('_')[0]}_${uuidFor(n)}"`)
  })
  return Scene.parse(JSON.parse(text))
}
