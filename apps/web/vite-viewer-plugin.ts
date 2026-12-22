import { build, type Plugin } from 'vite'

const VIRTUAL_ID = 'virtual:viewer-js'

/** The viewer entry compiled to one classic IIFE script, as a string (no import, no eval). */
async function bundleViewer(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    root: import.meta.dirname,
    publicDir: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      lib: { entry: 'src/viewer/main.ts', formats: ['iife'], name: 'TourViewer' },
    },
  })
  const output = Array.isArray(result) ? result[0] : result
  if (!output || !('output' in output)) throw new Error('The viewer bundle produced no output')
  const chunk = output.output.find((o) => o.type === 'chunk')
  if (!chunk || chunk.type !== 'chunk') throw new Error('The viewer bundle produced no chunk')
  return chunk.code
}

/**
 * `import viewerJs from 'virtual:viewer-js'`: the standalone viewer of the ZIP export as text.
 * It is compiled by a nested Vite build, so it works in build, dev and Vitest, and the text only
 * lands in the chunk that imports it (the deferred export).
 * shortcut: the nested build is cached per process; in `dev` an edit of the viewer needs a restart.
 */
export function viewerBundle(): Plugin {
  let code: Promise<string> | undefined
  return {
    name: 'viewer-bundle',
    resolveId: (id) => (id === VIRTUAL_ID ? `\0${VIRTUAL_ID}` : undefined),
    async load(id) {
      if (id !== `\0${VIRTUAL_ID}`) return undefined
      code ??= bundleViewer()
      return `export default ${JSON.stringify(await code)}`
    },
  }
}
