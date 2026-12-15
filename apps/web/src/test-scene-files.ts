// Test-only readers for shared/scene (schema and fixtures). Kept outside src/lib so coverage ignores it.
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SCENE_DIR = resolve(import.meta.dirname, '../../../shared/scene')

export const readSceneJson = (relativePath: string): unknown =>
  JSON.parse(readFileSync(resolve(SCENE_DIR, relativePath), 'utf8'))

/** Fixture file names (sorted) inside `valid` or `invalid`. */
export const fixtureNames = (dir: 'valid' | 'invalid'): string[] =>
  readdirSync(resolve(SCENE_DIR, 'fixtures', dir))
    .filter((f) => f.endsWith('.json'))
    .sort()
