import { unzipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import { originalIds, smallFlat, withUuidIds } from './export-fixtures'
import { exportSceneZip } from './export-scene-zip'

describe('exportSceneZip (real exporters)', () => {
  const scene = withUuidIds(smallFlat)

  test('holds the five files, scene.json without plan, photos or ids, and a GLB without ids', async () => {
    const zip = await exportSceneZip(scene, 2)
    const entries = unzipSync(zip)
    expect(Object.keys(entries).sort()).toEqual([
      'index.html',
      'scene-data.js',
      'scene.glb',
      'scene.json',
      'viewer.js',
    ])
    const json = JSON.parse(new TextDecoder().decode(entries['scene.json']))
    expect(json.plan).toBeNull()
    expect(json.photos).toEqual([])
    const glb = new TextDecoder('latin1').decode(entries['scene.glb'])
    // Each file inflated: the compressed ZIP bytes would match a short id by chance.
    const everything = Object.values(entries)
      .map((bytes) => new TextDecoder('latin1').decode(bytes))
      .join('\n')
    const data = new TextDecoder().decode(entries['scene-data.js'])
    const viewer = new TextDecoder().decode(entries['viewer.js'])
    const text = JSON.stringify(json)
    const uuidIds = [...JSON.stringify(scene).matchAll(/"([a-z]+_4f2a9c1e-[0-9a-f-]+)"/g)].map(
      (m) => m[1]!,
    )
    expect(uuidIds.length).toBeGreaterThan(0)
    for (const id of [...originalIds, ...uuidIds]) {
      expect(text).not.toContain(id)
      expect(glb).not.toContain(id)
      expect(everything).not.toContain(id)
      expect(data).not.toContain(id)
    }
    // The script the browser runs is classic: no import/export, so file:// can load it.
    expect(viewer).not.toMatch(/^\s*(import|export)\s/m)
    expect(data.startsWith('window.__TOUR__ = {')).toBe(true)
  })

  test('is byte-identical on every run', async () => {
    expect([...(await exportSceneZip(scene, 2))]).toEqual([...(await exportSceneZip(scene, 2))])
  })
})
