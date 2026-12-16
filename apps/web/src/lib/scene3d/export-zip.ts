import { strToU8, zipSync } from 'fflate'

// A fixed date keeps the ZIP bytes reproducible (and does not leak when it was exported).
const FIXED_MTIME = new Date(2000, 0, 1)

export interface ExportZipInput {
  glb: ArrayBuffer | Uint8Array
  sceneJson: string
  indexHtml: string
  viewerJs: string
}

/** The standalone web export (escena-canonica §6): index.html, the viewer, scene.glb, scene.json. */
export function buildExportZip({
  glb,
  sceneJson,
  indexHtml,
  viewerJs,
}: ExportZipInput): Uint8Array {
  return zipSync(
    {
      'index.html': strToU8(indexHtml),
      'viewer.js': strToU8(viewerJs),
      // The GLB is already binary and mostly floats: deflate gains little for the time it costs.
      'scene.glb': [glb instanceof Uint8Array ? glb : new Uint8Array(glb), { level: 0 }],
      'scene.json': strToU8(sceneJson),
    },
    { mtime: FIXED_MTIME },
  )
}

// shortcut: the plan does not define the standalone viewer yet, so this is a placeholder that only
// loads scene.json; replace it with the real 3D viewer bundle when the viewer task exists.
export const PLACEHOLDER_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Virtual tour</title>
  </head>
  <body>
    <pre id="summary">Loading…</pre>
    <script type="module" src="viewer.js"></script>
  </body>
</html>
`

export const PLACEHOLDER_VIEWER_JS = `// shortcut: placeholder viewer (no 3D yet); it needs a web server, fetch() fails on file://.
const scene = await (await fetch('scene.json')).json()
const rooms = scene.levels.flatMap((level) => level.rooms)
document.getElementById('summary').textContent =
  rooms.length + ' rooms: ' + rooms.map((room) => room.name).join(', ')
`
