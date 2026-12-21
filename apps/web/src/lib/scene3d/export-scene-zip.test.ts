import { unzipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import { originalIds, smallFlat, withUuidIds } from './export-fixtures'
import { exportSceneZip } from './export-scene-zip'

describe('exportSceneZip (real exporters)', () => {
  const scene = withUuidIds(smallFlat)

  test('holds the four files, scene.json without plan, photos or ids, and a GLB without ids', async () => {
    const zip = await exportSceneZip(scene, 2)
    const entries = unzipSync(zip)
    expect(Object.keys(entries).sort()).toEqual([
      'index.html',
      'scene.glb',
      'scene.json',
      'viewer.js',
    ])
    const json = JSON.parse(new TextDecoder().decode(entries['scene.json']))
    expect(json.plan).toBeNull()
    expect(json.photos).toEqual([])
    const glb = new TextDecoder('latin1').decode(entries['scene.glb'])
    const everything = new TextDecoder('latin1').decode(zip)
    const text = JSON.stringify(json)
    const uuidIds = [...JSON.stringify(scene).matchAll(/"([a-z]+_4f2a9c1e-[0-9a-f-]+)"/g)].map(
      (m) => m[1]!,
    )
    expect(uuidIds.length).toBeGreaterThan(0)
    for (const id of [...originalIds, ...uuidIds]) {
      expect(text).not.toContain(id)
      expect(glb).not.toContain(id)
      expect(everything).not.toContain(id)
    }
  })
})
