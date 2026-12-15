import {
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene as ThreeScene,
} from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import type { Scene } from '../scene/schema'
import { buildSceneGeometry } from './build-scene-geometry'
import type { LinearRgb } from './color'
import { prepareExportScene } from './export-scene-json'
import type { SceneInput } from './types'

const ROUGHNESS = 0.9
// escena-canonica §6: "yfov de 60° (por acordar)".
const START_CAMERA_YFOV_DEG = 60
const START_CAMERA_ASPECT = 16 / 9

function named(name: string, vtg: object, parent: Object3D): Object3D {
  const node = new Object3D()
  node.name = name
  node.userData = { vtg }
  parent.add(node)
  return node
}

/** Builds the glTF node tree of §6 for an approved scene. Plain colours, no textures. */
function buildExportScene(scene: Scene, sceneVersion: number): ThreeScene {
  const geometry = buildSceneGeometry(scene as SceneInput) // local SceneInput is looser on optionals; drops with types.ts
  const materials = new Map<string, MeshStandardMaterial>()
  const material = (id: string | undefined, fallback: LinearRgb) => {
    const key = id ?? ''
    const cached = materials.get(key)
    if (cached) return cached
    const source = scene.materials.find((m) => m.id === id)
    const made = new MeshStandardMaterial({ roughness: ROUGHNESS, metalness: 0 })
    made.color.setRGB(...fallback) // already linear, so the working colour space
    if (source) {
      made.name = source.name
      made.userData = { vtg: { id: source.id, prov: source.prov } }
    }
    materials.set(key, made)
    return made
  }

  const root = new Group()
  root.name = 'scene'
  root.userData = { vtg: { schemaVersion: scene.schemaVersion, sceneVersion, units: 'm' } }

  for (const level of scene.levels) {
    const levelNode = named(
      `level:${level.id}`,
      { id: level.id, heightM: level.heightM, prov: level.heightProv },
      root,
    )
    const wallNames = new Set(level.walls.map((w) => `wall:${w.id}`))
    const roomNames = new Set(level.rooms.map((r) => `room:${r.id}`))
    const openingNames = new Set(
      level.walls.flatMap((w) => w.openings.map((o) => `opening:${o.id}`)),
    )

    for (const wall of geometry.walls.filter((w) => wallNames.has(w.name))) {
      dropUvs(wall.geometry)
      const mesh = new Mesh(wall.geometry, material(level.wallMaterialId, wall.color))
      mesh.name = wall.name
      mesh.userData = { vtg: wall.extras.vtg }
      levelNode.add(mesh)
    }
    for (const room of geometry.rooms.filter((r) => roomNames.has(r.name))) {
      dropUvs(room.geometry)
      const floorMaterialId = level.rooms.find((r) => `room:${r.id}` === room.name)?.floorMaterialId
      const mesh = new Mesh(room.geometry, material(floorMaterialId, room.color))
      mesh.name = room.name
      mesh.userData = { vtg: room.extras.vtg }
      levelNode.add(mesh)
    }
    for (const opening of geometry.openings.filter((o) => openingNames.has(o.name))) {
      const node = named(opening.name, opening.extras.vtg, levelNode)
      node.position.set(...opening.position)
      node.rotation.y = opening.rotationY
    }
  }

  const start = new PerspectiveCamera(START_CAMERA_YFOV_DEG, START_CAMERA_ASPECT)
  start.name = 'camera:start'
  start.userData = { vtg: { prov: scene.tour.start.prov } }
  start.position.set(...geometry.camera.position)
  start.lookAt(...geometry.camera.target)
  root.add(start)

  const three = new ThreeScene()
  three.add(root)
  return three
}

function dropUvs(geometry: Mesh['geometry']) {
  geometry.deleteAttribute('uv') // no textures in v1, so the UVs are dead weight
}

/**
 * The approved scene as a binary GLB (escena-canonica section 6). It prepares the scene itself
 * (`prepareExportScene`: aliased ids, no plan or photos), so it cannot leak what D-32 forbids; call
 * `prepareExportScene` for `scene.json` too and the ids in both files match. Load it with a dynamic
 * import.
 */
export async function exportSceneGlb(scene: Scene, sceneVersion: number): Promise<ArrayBuffer> {
  const three = buildExportScene(prepareExportScene(scene), sceneVersion)
  try {
    const result = await new GLTFExporter().parseAsync(three, {
      binary: true,
      trs: true, // translation/rotation instead of a 4x4 matrix: readable, and what a viewer expects
    })
    if (!(result instanceof ArrayBuffer))
      throw new Error('GLTFExporter did not return a binary GLB')
    return result
  } finally {
    three.traverse((object) => {
      if (!(object instanceof Mesh)) return
      object.geometry.dispose()
      ;(object.material as MeshStandardMaterial).dispose()
    })
  }
}
