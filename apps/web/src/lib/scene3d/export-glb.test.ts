import { describe, expect, test } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { Scene } from '../scene/schema'
import { exportSceneGlb } from './export-glb'

const scene = Scene.parse(fixture)

interface GltfNode {
  name?: string
  translation?: number[]
  rotation?: number[]
  mesh?: number
  camera?: number
  children?: number[]
  extras?: { vtg?: Record<string, unknown> }
}
interface Gltf {
  asset: { version: string }
  scene: number
  scenes: { nodes: number[] }[]
  nodes: GltfNode[]
  meshes: unknown[]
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

async function parseGlb() {
  const glb = await exportSceneGlb(scene, 3)
  const view = new DataView(glb)
  const jsonLength = view.getUint32(12, true)
  const json = new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength))
  return { glb, view, jsonLength, gltf: JSON.parse(json) as Gltf }
}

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

  test('names one node per level, wall, room, opening, photo with a pose and the camera', async () => {
    const { gltf } = await parseGlb()
    expect(names(gltf, 'level:')).toEqual(['level:lvl_0'])
    expect(names(gltf, 'wall:')).toHaveLength(6)
    expect(names(gltf, 'room:').sort()).toEqual(['room:r_bath', 'room:r_bed', 'room:r_living'])
    expect(names(gltf, 'opening:')).toHaveLength(5)
    expect(names(gltf, 'opening:')).toContain('opening:o_entry')
    expect(names(gltf, 'photo:')).toEqual(['photo:0', 'photo:1'])
    expect(names(gltf, 'camera:')).toEqual(['camera:start'])
    expect(gltf.cameras[0]!.type).toBe('perspective')
    expect(gltf.cameras[0]!.perspective.yfov).toBeCloseTo(Math.PI / 3)
  })

  test('writes the extras.vtg of the scene, level, wall, room, opening and photo', async () => {
    const { gltf } = await parseGlb()
    expect(node(gltf, 'scene').extras?.vtg).toEqual({
      schemaVersion: '0.1.0',
      sceneVersion: 3,
      units: 'm',
    })
    expect(node(gltf, 'level:lvl_0').extras?.vtg).toMatchObject({ id: 'lvl_0', heightM: 2.5 })
    expect(node(gltf, 'wall:w_s').extras?.vtg).toMatchObject({ thicknessM: 0.2, heightM: 2.5 })
    expect(node(gltf, 'room:r_living').extras?.vtg).toMatchObject({ type: 'living_kitchen' })
    expect(node(gltf, 'opening:o_entry').extras?.vtg).toMatchObject({ type: 'door', widthM: 0.9 })
    expect(node(gltf, 'photo:1').extras?.vtg).toMatchObject({
      roomId: 'r_bed',
      assignmentProv: { source: 'user' },
      prov: { source: 'user' },
    })
  })

  test('puts known points in glTF axes: X = x, Y = up, Z = -y', async () => {
    const { gltf } = await parseGlb()
    // o_entry: door on w_s (a=[0,0], b=[8,0]) at offset 2, 2.1 m tall, sill 0.
    expect(node(gltf, 'opening:o_entry').translation).toEqual([2, 1.05, 0])
    // photo 0: pose [0.6, 0.6] at the 1.6 m eye height, yaw 35 deg => rotation about Y of -55 deg.
    const photo = node(gltf, 'photo:0')
    expect(photo.translation![0]).toBeCloseTo(0.6)
    expect(photo.translation![1]).toBeCloseTo(1.6)
    expect(photo.translation![2]).toBeCloseTo(-0.6)
    expect(photo.rotation![1]).toBeCloseTo(Math.sin((-55 * Math.PI) / 360))
    // camera:start: tour.start [2.5, 2.0], eye 1.6.
    expect(node(gltf, 'camera:start').translation).toEqual([2.5, 1.6, -2])
  })

  test('uses plain linear PBR colours and no textures', async () => {
    const { gltf } = await parseGlb()
    expect(gltf.textures).toBeUndefined()
    expect(gltf.images).toBeUndefined()
    expect(gltf.extensionsUsed).toBeUndefined()
    const [first] = gltf.materials
    expect(first!.pbrMetallicRoughness).toMatchObject({ metallicFactor: 0, roughnessFactor: 0.9 })
    const wood = gltf.materials.find((m) => m.extras?.vtg?.['id'] === 'mat_wood')!
    // #B08560 in linear light: the factor is not the sRGB byte value / 255.
    expect(wood.pbrMetallicRoughness.baseColorFactor[0]).toBeCloseTo(0.434, 2)
    expect(wood.extras?.vtg).toMatchObject({ prov: expect.anything() })
  })

  test('carries no photo file id or any UUID', async () => {
    const { glb } = await parseGlb()
    const text = new TextDecoder('latin1').decode(glb)
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  })
})
