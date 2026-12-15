import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { fixtureNames, readSceneJson } from '../../test-scene-files'
import {
  Scene,
  type Level,
  type Material,
  type Opening,
  type Photo,
  type Plan,
  type Prov,
  type Room,
  type Wall,
} from './schema'

// Minimal RFC 6902 (add / remove / replace), enough for the fixtures.
type Op = { op: 'add' | 'remove' | 'replace'; path: string; value?: unknown }
const unescape = (s: string): string => s.replaceAll('~1', '/').replaceAll('~0', '~')

function applyPatch(doc: unknown, ops: Op[]): unknown {
  const root = structuredClone(doc) as Record<string, unknown>
  for (const { op, path, value } of ops) {
    const segs = path.split('/').slice(1).map(unescape)
    const last = segs.pop() as string
    const parent = segs.reduce<unknown>((node, s) => (node as Record<string, unknown>)[s], root)
    if (Array.isArray(parent)) {
      const i = last === '-' ? parent.length : Number(last)
      if (op === 'add') parent.splice(i, 0, value)
      else if (op === 'remove') parent.splice(i, 1)
      else parent[i] = value
    } else {
      const obj = parent as Record<string, unknown>
      if (op === 'remove') delete obj[last]
      else obj[last] = value
    }
  }
  return root
}

const toPointer = (path: readonly PropertyKey[]): string =>
  path.map((s) => '/' + String(s).replaceAll('~', '~0').replaceAll('/', '~1')).join('')

// README rule: any issue path that is an ancestor or a descendant of expectedPath, by whole
// segments. The root (`''`) is related to everything only when expectedPath is itself the root.
const isRelated = (issuePath: string, expectedPath: string): boolean => {
  const a = issuePath.split('/').slice(1)
  const b = expectedPath.split('/').slice(1)
  const n = Math.min(a.length, b.length)
  if (n === 0) return a.length === b.length
  return a.slice(0, n).every((seg, i) => seg === b[i])
}

describe('isRelated', () => {
  it.each([
    ['/a/b', '/a/b', true],
    ['/a', '/a/b', true],
    ['/a/b/c', '/a/b', true],
    ['/a/bc', '/a/b', false],
    ['/a/x', '/a/b', false],
    ['', '/a/b', false],
    ['/a/b', '', false],
    ['', '', true],
  ])('%j vs %j -> %s', (issue, expected, want) => {
    expect(isRelated(issue, expected)).toBe(want)
  })
})

describe('fixture corpus', () => {
  it.each(fixtureNames('valid'))('valid/%s passes', (file) => {
    const result = Scene.safeParse(readSceneJson(`fixtures/valid/${file}`))
    expect(result.error?.issues ?? []).toEqual([])
  })

  it.each(fixtureNames('invalid'))('invalid/%s fails at expectedPath', (file) => {
    const fx = readSceneJson(`fixtures/invalid/${file}`) as {
      base: string
      patch: Op[]
      expectedPath: string
    }
    const base = readSceneJson(`fixtures/${fx.base}`)
    expect(Scene.safeParse(base).success).toBe(true)

    const result = Scene.safeParse(applyPatch(base, fx.patch))
    expect(result.success).toBe(false)
    const paths = (result.error?.issues ?? []).map((i) => toPointer(i.path))
    expect(paths.some((p) => isRelated(p, fx.expectedPath))).toBe(true)
  })
})

// Coverage: every keyword that constrains a value, per path. Conditionals (if/then in Prov and
// calibration) are not compared; the invalid corpus covers them.
const KEYWORDS = [
  'type',
  'enum',
  'const',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'additionalProperties',
] as const

type Node = {
  $ref?: string
  anyOf?: Node[]
  properties?: Record<string, Node>
  required?: string[]
  items?: Node
  prefixItems?: Node[]
  [key: string]: unknown
}
type Shape = Record<string, unknown>

// Differences in how z.toJSONSchema spells the same constraint.
function normalize(node: Node): Node {
  const out: Node = { ...node }
  // Tuples: zod emits prefixItems with fixed length; the source uses items + min/maxItems.
  if (out.prefixItems) {
    out.items = out.prefixItems[0] as Node
    out.minItems = out.maxItems = out.prefixItems.length
    delete out.prefixItems
  }
  // `enum` / `const` already fix the type, the source does not repeat it.
  if (out.enum !== undefined || out.const !== undefined) delete out.type
  // Plain z.number().int() adds the safe-integer range when no explicit bound is given.
  for (const k of ['minimum', 'maximum'] as const) {
    if (Math.abs(out[k] as number) === Number.MAX_SAFE_INTEGER) delete out[k]
  }
  return out
}

function collect(node: Node, path: string, resolveRef: (ref: string) => Node, out: Shape): void {
  if (node.$ref) return collect(resolveRef(node.$ref), path, resolveRef, out)
  const n = normalize(node)
  node.anyOf?.forEach((b, i) => collect(b, `${path}?${i}`, resolveRef, out))
  const constraints: Shape = {}
  for (const k of KEYWORDS) {
    if (n[k] !== undefined) constraints[k] = k === 'enum' ? [...(n[k] as unknown[])].sort() : n[k]
  }
  if (Object.keys(constraints).length > 0) out[`${path}#constraints`] = constraints
  if (n.items) collect(n.items, `${path}[]`, resolveRef, out)
  if (n.properties) {
    out[`${path}#props`] = Object.keys(n.properties).sort()
    out[`${path}#required`] = [...(n.required ?? [])].sort()
    for (const [k, v] of Object.entries(n.properties)) {
      collect(v, `${path}.${k}`, resolveRef, out)
    }
  }
}

describe('coverage against scene.schema.json', () => {
  it('matches properties, required and every value constraint', () => {
    const source = readSceneJson('scene.schema.json') as Node & {
      $defs: Record<string, Node>
    }
    const fromSource: Shape = {}
    collect(source, '', (ref) => source.$defs[ref.replace('#/$defs/', '')] as Node, fromSource)

    const generated = z.toJSONSchema(Scene) as Node
    const fromZod: Shape = {}
    collect(
      generated,
      '',
      (ref) => {
        throw new Error(`unexpected $ref in zod output: ${ref}`)
      },
      fromZod,
    )

    expect(fromZod).toEqual(fromSource)
    expect(Object.keys(fromSource).length).toBeGreaterThan(100)
  })
})

// Compile-time check that the inferred types accept the documented shapes (and use each export).
describe('inferred types', () => {
  it('compose into a scene that parses', () => {
    const user: Prov = { source: 'user' }
    const opening: Opening = {
      id: 'o_1',
      type: 'door',
      offsetM: 1,
      widthM: 0.8,
      heightM: 2.1,
      sillM: 0,
      prov: user,
    }
    const wall: Wall = {
      id: 'w_1',
      a: [0, 0],
      b: [4, 0],
      thicknessM: 0.2,
      prov: user,
      openings: [opening],
    }
    const room: Room = {
      id: 'r_1',
      polygon: [
        [0, 0],
        [4, 0],
        [4, 3],
      ],
      prov: user,
      name: 'Room',
      type: 'other',
      labelProv: user,
    }
    const level: Level = {
      id: 'lvl_0',
      heightM: 2.5,
      heightProv: { source: 'default' },
      wallMaterialId: 'mat_1',
      walls: [wall],
      rooms: [room],
    }
    const material: Material = { id: 'mat_1', name: 'Wall', colorHex: '#FFFFFF', prov: user }
    const plan: Plan = {
      fileId: '3a1f0c52-7b9e-4d21-8c6a-1e5b9f0d2a10',
      widthPx: 100,
      heightPx: 100,
      calibration: {
        metersPerPx: 0.01,
        originPx: [0, 100],
        method: 'assumed',
        prov: { source: 'default' },
      },
    }
    const photo: Photo = {
      fileId: '6f1c2a9e-3b7d-4c1e-9a52-0d8e4b7f1a01',
      roomId: null,
      assignmentProv: user,
    }
    const scene = {
      schemaVersion: '0.1.0',
      plan,
      levels: [level],
      materials: [material],
      photos: [photo],
      tour: { start: { position: [1, 1], yawDeg: 0, eyeHeightM: 1.6, prov: user } },
    }
    expect(Scene.safeParse(scene).success).toBe(true)
  })
})
