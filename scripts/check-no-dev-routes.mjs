// Fails if a production build of apps/web ships the /dev/ui gallery (it is dev and e2e only).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

// Minified code renames identifiers, so the markers are literals that survive (UI text). The 3D
// viewer itself (three, R3F, its fallback text) is production code since the pre-flight page.
const MARKERS = [
  'UiGallery',
  'UI primitives',
  'SceneDevPage',
  'small-flat in 3D',
  'PreflightDevPage',
  'preflight editor (dev)',
  'Loading the editor',
]
const dist = join(import.meta.dirname, '..', 'apps', 'web', 'dist')

const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))

const leaks = files.filter((file) => {
  const text = file.endsWith('.woff2') ? '' : readFileSync(file, 'utf8')
  return MARKERS.some((marker) => file.includes(marker) || text.includes(marker))
})

// The 3D viewer is production code, but it loads on demand: the entry chunk must not carry three
// or React Three Fiber (they weigh most of the app). The lazy chunk is the control that proves the
// marker is still the one a build of R3F leaves, so the check cannot go blind unnoticed.
const R3F = ['@react-three', '__r3f']
const named = (pattern) => files.filter((file) => pattern.test(file.replaceAll('\\', '/')))
const [entry, viewer] = [
  named(/\/assets\/index-[^/]*\.js$/),
  named(/\/assets\/SceneView-[^/]*\.js$/),
]
const read = (list) => list.map((file) => readFileSync(file, 'utf8')).join('\n')
const bundled = (text) => R3F.some((marker) => text.includes(marker))
if (entry.length === 0 || viewer.length === 0 || !bundled(read(viewer))) {
  console.error(
    'Cannot check the entry chunk: the index and SceneView chunks, or the R3F marker, are gone',
  )
  process.exit(1)
}
if (bundled(read(entry))) {
  console.error(`The entry chunk carries the 3D viewer's libraries:\n${entry.join('\n')}`)
  process.exit(1)
}

if (leaks.length > 0) {
  console.error(`The dev gallery reached the production build:\n${leaks.join('\n')}`)
  process.exit(1)
}
console.log(`ok: no dev gallery in ${files.length} files of apps/web/dist`)
