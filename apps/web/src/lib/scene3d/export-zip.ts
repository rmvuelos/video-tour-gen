import { strToU8, zipSync } from 'fflate'

// A fixed date keeps the ZIP bytes reproducible (and does not leak when it was exported).
const FIXED_MTIME = new Date(2000, 0, 1)

export interface ExportZipInput {
  glb: ArrayBuffer | Uint8Array
  sceneJson: string
  indexHtml: string
  viewerJs: string
}

/**
 * The standalone web export (escena-canonica §6): index.html, the viewer, scene.glb, scene.json,
 * and scene-data.js, the same two files as a script so index.html works from disk (file://),
 * where a browser blocks fetch() and module imports.
 */
export function buildExportZip({
  glb,
  sceneJson,
  indexHtml,
  viewerJs,
}: ExportZipInput): Uint8Array {
  const glbBytes = glb instanceof Uint8Array ? glb : new Uint8Array(glb)
  return zipSync(
    {
      'index.html': strToU8(indexHtml),
      'viewer.js': strToU8(viewerJs),
      'scene-data.js': strToU8(sceneDataScript(glbBytes, sceneJson)),
      // The GLB is already binary and mostly floats: deflate gains little for the time it costs.
      'scene.glb': [glbBytes, { level: 0 }],
      'scene.json': strToU8(sceneJson),
    },
    { mtime: FIXED_MTIME },
  )
}

const CHUNK = 0x8000

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK)
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(binary)
}

/** A classic script that hands the GLB (base64) and the scene to the viewer as a global. */
function sceneDataScript(glb: Uint8Array, sceneJson: string): string {
  return `window.__TOUR__ = { glb: "${toBase64(glb)}", scene: ${sceneJson} }\n`
}

// No inline script or style, no remote origin: scripts are the two files next to index.html.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

export const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${CSP}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Virtual tour</title>
  </head>
  <body>
    <noscript>This virtual tour needs JavaScript.</noscript>
    <script src="scene-data.js"></script>
    <script src="viewer.js"></script>
  </body>
</html>
`
