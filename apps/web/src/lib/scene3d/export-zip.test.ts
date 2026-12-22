import { unzipSync } from 'fflate'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { INDEX_HTML, buildExportZip } from './export-zip'

const input = {
  glb: new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]),
  sceneJson: '{"schemaVersion":"0.1.0"}',
  indexHtml: '<!doctype html><title>tour</title>',
  viewerJs: 'console.log("viewer")',
}

describe('buildExportZip', () => {
  const entries = unzipSync(buildExportZip(input))
  const text = (name: string) => new TextDecoder().decode(entries[name])

  test('holds exactly index.html, the viewer, its data script, scene.glb and scene.json', () => {
    expect(Object.keys(entries).sort()).toEqual([
      'index.html',
      'scene-data.js',
      'scene.glb',
      'scene.json',
      'viewer.js',
    ])
  })

  test('scene-data.js sets the global the viewer reads: the GLB in base64 and the scene', () => {
    const tour: { glb?: string; scene?: unknown } = {}
    new Function('window', text('scene-data.js'))({
      set __TOUR__(value: typeof tour) {
        Object.assign(tour, value)
      },
    })
    expect([...Uint8Array.from(atob(tour.glb!), (c) => c.charCodeAt(0))]).toEqual([...input.glb])
    expect(tour.scene).toEqual(JSON.parse(input.sceneJson))
  })

  test('round-trips every entry byte for byte', () => {
    expect([...entries['scene.glb']!]).toEqual([...input.glb])
    expect(text('scene.json')).toBe(input.sceneJson)
    expect(text('index.html')).toBe(input.indexHtml)
    expect(text('viewer.js')).toBe(input.viewerJs)
  })
})

describe('INDEX_HTML', () => {
  test('loads the data and the viewer as classic scripts, which work from file://', () => {
    expect(INDEX_HTML).toMatch(
      /<script src="scene-data\.js"><\/script>\s*<script src="viewer\.js">/,
    )
    expect(INDEX_HTML).not.toContain('type="module"')
  })

  test('has a CSP with no inline code, no eval and no remote origin', () => {
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(INDEX_HTML)?.[1]
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toMatch(/unsafe-|https?:|\*/)
    expect(INDEX_HTML).not.toMatch(/<script(?![^>]*\ssrc=)/)
    expect(INDEX_HTML).not.toMatch(/<style|https?:\/\//)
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
