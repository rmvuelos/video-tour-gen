import type { Scene } from '../scene/schema'

/**
 * The scene as it leaves the app (D-32): no plan (it carries a `fileId`) and no photos (their
 * `fileId`s and poses). Geometry, materials and tour start are kept and still parse as a Scene.
 */
export function sanitizeSceneForExport(scene: Scene): Scene {
  return { ...scene, plan: null, photos: [] }
}
