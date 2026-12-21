import type { Scene } from '../scene/schema'
import { exportSceneGlb } from './export-glb'
import { prepareExportScene } from './export-scene-json'
import { PLACEHOLDER_INDEX_HTML, PLACEHOLDER_VIEWER_JS, buildExportZip } from './export-zip'

/** The standalone web export of an approved scene, as the bytes of the ZIP. */
export async function exportSceneZip(scene: Scene, sceneVersion: number): Promise<Uint8Array> {
  return buildExportZip({
    glb: await exportSceneGlb(scene, sceneVersion),
    sceneJson: JSON.stringify(prepareExportScene(scene), null, 2),
    indexHtml: PLACEHOLDER_INDEX_HTML,
    viewerJs: PLACEHOLDER_VIEWER_JS,
  })
}
