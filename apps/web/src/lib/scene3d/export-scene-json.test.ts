import { describe, expect, test } from 'vitest'
import { Scene } from '../scene/schema'
import { originalIds, sceneIds, smallFlat, withUuidIds } from './export-fixtures'
import { prepareExportScene } from './export-scene-json'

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

describe('prepareExportScene (D-32)', () => {
  const source = withUuidIds(smallFlat)
  const exported = prepareExportScene(source)

  test('the source scene does contain what must be removed', () => {
    expect(JSON.stringify(source)).toMatch(UUID)
    expect([...walk(source)].some((e) => e.key === 'fileId')).toBe(true)
    expect(sceneIds(source).every((id) => UUID.test(id))).toBe(true)
  })

  test('carries no forbidden key, no UUID and none of the original ids', () => {
    const original = new Set([...sceneIds(source), ...originalIds])
    for (const { path, key, text } of walk(exported)) {
      expect(FORBIDDEN_KEYS.has(key ?? ''), `forbidden key at ${path}`).toBe(false)
      expect(UUID.test(key ?? text ?? ''), `UUID at ${path}`).toBe(false)
      expect(original.has(text ?? ''), `original id at ${path}`).toBe(false)
    }
  })

  test('drops the plan and the photos', () => {
    expect(exported.plan).toBeNull()
    expect(exported.photos).toEqual([])
  })

  test('renames every id to a stable alias by document order', () => {
    const [level] = exported.levels
    expect(level!.id).toBe('level_1')
    expect(exported.materials.map((m) => m.id)).toEqual(['mat_1', 'mat_2', 'mat_3'])
    expect(level!.walls.map((w) => w.id)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `wall_${n}`))
    expect(level!.walls.flatMap((w) => w.openings.map((o) => o.id))).toEqual(
      [1, 2, 3, 4, 5].map((n) => `opening_${n}`),
    )
    expect(level!.rooms.map((r) => r.id)).toEqual(['room_1', 'room_2', 'room_3'])
  })

  test('updates the references to materials', () => {
    const [level] = exported.levels
    const materialIds = new Set(exported.materials.map((m) => m.id))
    expect(materialIds.has(level!.wallMaterialId)).toBe(true)
    expect(level!.rooms.map((r) => r.floorMaterialId)).toEqual(['mat_2', 'mat_2', 'mat_3'])
    expect(level!.wallMaterialId).toBe('mat_1')
  })

  test('keeps the geometry, tour and still is a valid canonical scene', () => {
    const strip = (s: Scene) => s.levels[0]!.walls.map((w) => [w.a, w.b, w.thicknessM])
    expect(strip(exported)).toEqual(strip(source))
    expect(exported.tour).toEqual(source.tour)
    expect(Scene.safeParse(exported).success).toBe(true)
  })

  test('has exactly the reviewed top-level keys', () => {
    expect(Object.keys(exported).sort()).toEqual(
      ['levels', 'materials', 'photos', 'plan', 'schemaVersion', 'tour'].sort(),
    )
  })

  test('is idempotent and does not mutate its input', () => {
    const copy = structuredClone(source)
    expect(prepareExportScene(exported)).toEqual(exported)
    expect(source).toEqual(copy)
  })
})
