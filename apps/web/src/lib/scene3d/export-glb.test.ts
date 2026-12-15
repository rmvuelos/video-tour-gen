import { BufferGeometry, Quaternion, Vector3 } from 'three'
import { describe, expect, test, vi } from 'vitest'
import type { Scene } from '../scene/schema'
import { originalIds, sceneIds, smallFlat, withUuidIds } from './export-fixtures'
import { exportSceneGlb } from './export-glb'
import { prepareExportScene } from './export-scene-json'

const scene = withUuidIds(smallFlat)

interface GltfNode {
  name?: string
  translation?: number[]
  rotation?: number[]
  mesh?: number
  camera?: number
  children?: number[]
  extras?: { vtg?: Record<string, unknown> }
}
interface Accessor {
  bufferView: number
  byteOffset?: number
  count: number
  type: string
  min?: number[]
  max?: number[]
}
interface Gltf {
  accessors: Accessor[]
  bufferViews: { byteOffset?: number }[]
  meshes: { primitives: { attributes: Record<string, number> }[] }[]
  asset: { version: string }
  scene: number
  scenes: { nodes: number[] }[]
  nodes: GltfNode[]
  materials: {
    pbrMetallicRoughness: {
      baseColorFactor: number[]
      metallicFactor: number
      roughnessFactor: number
    }
    extras?: { vtg?: Record<string, unknown> }
  }[]
  cameras: { type: string; perspective: { yfov: number } }[]
  images?: unknown[]
  textures?: unknown[]
  extensionsUsed?: string[]
  extras?: { vtg?: Record<string, unknown> }
}

async function parseGlb(input: Scene = scene) {
  const glb = await exportSceneGlb(input, 3)
  const view = new DataView(glb)
  const jsonLength = view.getUint32(12, true)
  const json = new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength))
  const binHeader = 20 + jsonLength
  return { glb, view, jsonLength, binHeader, gltf: JSON.parse(json) as Gltf }
}

/** The float VEC3 values of one accessor, read from the BIN chunk. */
function vec3s({ glb, binHeader, gltf }: Awaited<ReturnType<typeof parseGlb>>, index: number) {
  const accessor = gltf.accessors[index]!
  const offset =
    binHeader +
    8 +
    (gltf.bufferViews[accessor.bufferView]!.byteOffset ?? 0) +
    (accessor.byteOffset ?? 0)
  const floats = new Float32Array(glb.slice(offset, offset + accessor.count * 12))
  return Array.from({ length: accessor.count }, (_, i) => [...floats.slice(i * 3, i * 3 + 3)])
}

const attribute = (gltf: Gltf, name: string, semantic: string) =>
  gltf.meshes[node(gltf, name).mesh!]!.primitives[0]!.attributes[semantic]!

const names = (gltf: Gltf, prefix: string) =>
  gltf.nodes.filter((n) => n.name?.startsWith(prefix)).map((n) => n.name)
const node = (gltf: Gltf, name: string) => gltf.nodes.find((n) => n.name === name)!

describe('exportSceneGlb on small-flat', () => {
  test('is a binary glTF 2 whose declared length and JSON chunk are valid', async () => {
    const { glb, view, jsonLength } = await parseGlb()
    expect(view.getUint32(0, true)).toBe(0x46546c67) // 'glTF'
    expect(view.getUint32(4, true)).toBe(2)
    expect(view.getUint32(8, true)).toBe(glb.byteLength)
    expect(view.getUint32(16, true)).toBe(0x4e4f534a) // 'JSON'
    expect(jsonLength % 4).toBe(0)
  })

  test('ends with a 4-byte aligned BIN chunk that fills the declared length', async () => {
    const { glb, view, binHeader } = await parseGlb()
    const binLength = view.getUint32(binHeader, true)
    expect(view.getUint32(binHeader + 4, true)).toBe(0x004e4942) // 'BIN\0'
    expect(binLength % 4).toBe(0)
    expect(binHeader + 8 + binLength).toBe(glb.byteLength)
  })

  test('names one node per level, wall, room, opening and the camera, but no photos', async () => {
    const { gltf } = await parseGlb()
    expect(names(gltf, 'level:')).toEqual(['level:level_1'])
    expect(names(gltf, 'wall:')).toHaveLength(6)
    expect(names(gltf, 'room:').sort()).toEqual(['room:room_1', 'room:room_2', 'room:room_3'])
    expect(names(gltf, 'opening:')).toHaveLength(5)
    expect(names(gltf, 'opening:')).toContain('opening:opening_1')
    expect(names(gltf, 'photo:')).toEqual([])
    expect(names(gltf, 'camera:')).toEqual(['camera:start'])
    expect(gltf.cameras[0]!.type).toBe('perspective')
    expect(gltf.cameras[0]!.perspective.yfov).toBeCloseTo(Math.PI / 3)
  })

  test('writes the extras.vtg of the scene, level, wall, room and opening', async () => {
    const { gltf } = await parseGlb()
    expect(node(gltf, 'scene').extras?.vtg).toEqual({
      schemaVersion: '0.1.0',
      sceneVersion: 3,
      units: 'm',
    })
    expect(node(gltf, 'level:level_1').extras?.vtg).toMatchObject({ id: 'level_1', heightM: 2.5 })
    expect(node(gltf, 'wall:wall_1').extras?.vtg).toMatchObject({ thicknessM: 0.2, heightM: 2.5 })
    expect(node(gltf, 'room:room_1').extras?.vtg).toMatchObject({ type: 'living_kitchen' })
    expect(node(gltf, 'opening:opening_1').extras?.vtg).toMatchObject({ type: 'door', widthM: 0.9 })
  })

  test('puts known points in glTF axes: X = x, Y = up, Z = -y', async () => {
    const { gltf } = await parseGlb()
    // opening_1 (o_entry): door on wall_1 (a=[0,0], b=[8,0]) at offset 2, 2.1 m tall, sill 0.
    expect(node(gltf, 'opening:opening_1').translation).toEqual([2, 1.05, 0])
    // opening_2 (o_win_living): window on wall_3 (a=[8,4], b=[0,4]) at offset 5.5, sill 0.9, 1.2 m.
    expect(node(gltf, 'opening:opening_2').translation).toEqual([2.5, 1.5, -4])
    // camera:start: tour.start [2.5, 2.0], eye 1.6.
    expect(node(gltf, 'camera:start').translation).toEqual([2.5, 1.6, -2])
  })

  test('rotates an opening about +Y so its X runs along the wall', async () => {
    const { gltf } = await parseGlb()
    // opening_4 (o_door_bath) sits on wall_5, which runs along +y: its local X is the wall axis.
    const [x, y, z, w] = node(gltf, 'opening:opening_4').rotation!
    const axisX = new Vector3(1, 0, 0).applyQuaternion(new Quaternion(x, y, z, w))
    expect(axisX.x).toBeCloseTo(0)
    expect(axisX.z).toBeCloseTo(-1) // +y in the plan is -Z in glTF
    expect(node(gltf, 'opening:opening_4').translation).toEqual([5, 1.05, -0.8])
  })

  test('points camera:start along the yaw: forward = (cos, 0, -sin)', async () => {
    const turned = { ...scene, tour: { start: { ...scene.tour.start, yawDeg: 35 } } }
    const { gltf } = await parseGlb(turned)
    const [x, y, z, w] = node(gltf, 'camera:start').rotation!
    const forward = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(x, y, z, w))
    expect(forward.x).toBeCloseTo(Math.cos((35 * Math.PI) / 180))
    expect(forward.y).toBeCloseTo(0)
    expect(forward.z).toBeCloseTo(-Math.sin((35 * Math.PI) / 180))
  })

  test('has POSITION bounds that match the extruded wall and floor', async () => {
    const parsed = await parseGlb()
    const { gltf } = parsed
    // wall_1: 8 m along +x with 0.2 m thickness (+-0.1 beyond the axis ends), 2.5 m high.
    const wall = gltf.accessors[attribute(gltf, 'wall:wall_1', 'POSITION')]!
    expect(wall.min!.map((v) => Math.round(v * 1000) / 1000)).toEqual([-0.1, 0, -0.1])
    expect(wall.max!.map((v) => Math.round(v * 1000) / 1000)).toEqual([8.1, 2.5, 0.1])
    // room_1 spans x 0..5 and y 0..4, i.e. Z 0..-4, on the floor.
    const floor = gltf.accessors[attribute(gltf, 'room:room_1', 'POSITION')]!
    expect(floor.min!.map((v) => (Math.abs(v) < 1e-6 ? 0 : v))).toEqual([0, 0, -4])
    expect(floor.max!.map((v) => (Math.abs(v) < 1e-6 ? 0 : v))).toEqual([5, 0, 0])
    // The declared bounds are the real ones.
    const points = vec3s(parsed, attribute(gltf, 'room:room_1', 'POSITION'))
    expect(Math.max(...points.map((p) => p[0]!))).toBeCloseTo(5)
  })

  test('gives the floor normals that look up (+Y)', async () => {
    const parsed = await parseGlb()
    const normals = vec3s(parsed, attribute(parsed.gltf, 'room:room_1', 'NORMAL'))
    expect(normals.length).toBeGreaterThan(0)
    for (const n of normals) expect(n).toEqual([0, 1, 0])
  })

  test('uses plain linear PBR colours and no textures', async () => {
    const { gltf } = await parseGlb()
    expect(gltf.textures).toBeUndefined()
    expect(gltf.images).toBeUndefined()
    expect(gltf.extensionsUsed).toBeUndefined()
    const [first] = gltf.materials
    expect(first!.pbrMetallicRoughness).toMatchObject({ metallicFactor: 0, roughnessFactor: 0.9 })
    const wood = gltf.materials.find((m) => m.extras?.vtg?.['id'] === 'mat_2')!
    // #B08560 in linear light: the factor is not the sRGB byte value / 255.
    expect(wood.pbrMetallicRoughness.baseColorFactor[0]).toBeCloseTo(0.434, 2)
    expect(wood.extras?.vtg).toMatchObject({ prov: expect.anything() })
  })

  test('carries no UUID, photo file id or original id, even from a UUID-id scene', async () => {
    const { glb } = await parseGlb()
    const text = new TextDecoder('latin1').decode(glb)
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    for (const id of [...sceneIds(scene), ...originalIds]) expect(text).not.toContain(`"${id}"`)
  })

  test('is the same GLB from the raw scene as from an already prepared one', async () => {
    const raw = new Uint8Array((await parseGlb()).glb)
    const prepared = new Uint8Array((await parseGlb(prepareExportScene(scene))).glb)
    expect([...prepared]).toEqual([...raw])
  })

  test('disposes the geometries it built, even when the export fails', async () => {
    const dispose = vi.spyOn(BufferGeometry.prototype, 'dispose')
    await parseGlb()
    expect(dispose.mock.calls.length).toBeGreaterThanOrEqual(9) // 6 walls + 3 floors
    dispose.mockClear()
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js')
    vi.spyOn(GLTFExporter.prototype, 'parseAsync').mockRejectedValueOnce(new Error('boom'))
    await expect(parseGlb()).rejects.toThrow('boom')
    expect(dispose).toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
