import validator from 'gltf-validator'
import { describe, expect, test } from 'vitest'
import { smallFlat } from './export-fixtures'
import { exportSceneGlb } from './export-glb'

describe('the GLB against the official Khronos validator', () => {
  test('has no errors for small-flat', async () => {
    const glb = new Uint8Array(await exportSceneGlb(smallFlat, 1))
    const { issues } = await validator.validateBytes(glb)
    expect(
      issues.messages.filter((m) => m.severity === 0).map((m) => `${m.code} ${m.pointer}`),
    ).toEqual([])
    expect(issues.numErrors).toBe(0)
    if (issues.numWarnings > 0)
      console.info('gltf-validator warnings:', JSON.stringify(issues.messages))
  })

  test('does flag a damaged GLB, so a pass means something', async () => {
    const glb = new Uint8Array(await exportSceneGlb(smallFlat, 1))
    const { issues } = await validator.validateBytes(glb.slice(0, glb.length - 40))
    expect(issues.numErrors).toBeGreaterThan(0)
  })
})
