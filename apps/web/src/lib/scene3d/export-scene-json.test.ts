import { describe, expect, test } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import { Scene } from '../scene/schema'
import { sanitizeSceneForExport } from './export-scene-json'

const scene = Scene.parse(fixture)
const FORBIDDEN_KEYS = new Set(['fileId', 'projectId', 'userId', 'ownerId'])
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Every key and string value of the document, at any depth. */
function* walk(
  value: unknown,
  path = '$',
): Generator<{ path: string; key?: string; text?: string }> {
  if (typeof value === 'string') yield { path, text: value }
  else if (Array.isArray(value))
    for (const [i, v] of value.entries()) yield* walk(v, `${path}[${i}]`)
  else if (value && typeof value === 'object')
    for (const [key, v] of Object.entries(value)) {
      yield { path: `${path}.${key}`, key }
      yield* walk(v, `${path}.${key}`)
    }
}

describe('sanitizeSceneForExport (D-32)', () => {
  const exported = sanitizeSceneForExport(scene)

  test('the source scene does contain what must be removed', () => {
    expect(JSON.stringify(scene)).toMatch(UUID)
    expect([...walk(scene)].some((e) => e.key === 'fileId')).toBe(true)
  })

  test('carries no forbidden key and no UUID anywhere', () => {
    for (const { path, key, text } of walk(exported)) {
      expect(FORBIDDEN_KEYS.has(key ?? ''), `forbidden key at ${path}`).toBe(false)
      expect(UUID.test(key ?? text ?? ''), `UUID at ${path}`).toBe(false)
      expect(UUID.test(path), `UUID in key at ${path}`).toBe(false)
    }
  })

  test('keeps the geometry and still is a valid canonical scene', () => {
    expect(exported.plan).toBeNull()
    expect(exported.photos).toEqual([])
    expect(exported.levels).toEqual(scene.levels)
    expect(exported.materials).toEqual(scene.materials)
    expect(exported.tour).toEqual(scene.tour)
    expect(Scene.safeParse(exported).success).toBe(true)
  })

  test('does not mutate its input', () => {
    const copy = structuredClone(scene)
    sanitizeSceneForExport(scene)
    expect(scene).toEqual(copy)
  })
})
