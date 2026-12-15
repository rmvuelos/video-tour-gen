import { unzipSync } from 'fflate'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { PLACEHOLDER_INDEX_HTML, PLACEHOLDER_VIEWER_JS, buildExportZip } from './export-zip'

const input = {
  glb: new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]),
  sceneJson: '{"schemaVersion":"0.1.0"}',
  indexHtml: '<!doctype html><title>tour</title>',
  viewerJs: 'console.log("viewer")',
}

describe('buildExportZip', () => {
  const entries = unzipSync(buildExportZip(input))
  const text = (name: string) => new TextDecoder().decode(entries[name])

  test('holds exactly index.html, the viewer, scene.glb and scene.json', () => {
    expect(Object.keys(entries).sort()).toEqual([
      'index.html',
      'scene.glb',
      'scene.json',
      'viewer.js',
    ])
  })

  test('round-trips every entry byte for byte', () => {
    expect([...entries['scene.glb']!]).toEqual([...input.glb])
    expect(text('scene.json')).toBe(input.sceneJson)
    expect(text('index.html')).toBe(input.indexHtml)
    expect(text('viewer.js')).toBe(input.viewerJs)
  })
})

describe('placeholder viewer', () => {
  test('index.html loads viewer.js, which reads scene.json', () => {
    expect(PLACEHOLDER_INDEX_HTML).toContain('src="viewer.js"')
    expect(PLACEHOLDER_VIEWER_JS).toContain("fetch('scene.json')")
  })
})

describe('buildExportZip determinism', () => {
  afterEach(() => vi.useRealTimers())

  test('gives identical bytes whenever it runs', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-02T03:04:05Z'))
    const first = buildExportZip(input)
    vi.setSystemTime(new Date('2031-07-08T09:10:11Z'))
    expect([...buildExportZip(input)]).toEqual([...first])
  })
})
