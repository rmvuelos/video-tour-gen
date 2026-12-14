import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// U+FFFD is what a broken encoding leaves behind; it reached the UI twice (FileCard, PdfPagePicker).
const REPLACEMENT = String.fromCharCode(0xfffd)
const ROOTS = ['src', 'e2e'].map((dir) => join(import.meta.dirname, '..', dir))

function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.(tsx?|css)$/.test(path))
    .map((path) => join(dir, path))
}

describe('source text', () => {
  it('has no U+FFFD replacement characters', () => {
    const broken = ROOTS.flatMap(sources).filter((path) =>
      readFileSync(path, 'utf8').includes(REPLACEMENT),
    )
    expect(broken).toEqual([])
  })
})
