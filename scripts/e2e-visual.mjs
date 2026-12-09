// Visual regression run: a Playwright server in the official Linux image renders the @visual specs,
// the runner on this machine drives it (see apps/web/playwright.config.ts). Same pixels everywhere.
// Usage: node scripts/e2e-visual.mjs [playwright args, e.g. --update-snapshots]
// Always removes the container it starts, also when the run fails.
import { spawnSync } from 'node:child_process'
import process from 'node:process'

// Keep the tag equal to the exact @playwright/test version; the digest pins the image contents.
const PLAYWRIGHT_VERSION = '1.65.1'
const IMAGE =
  'mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579'
const PORT = 3100
const NAME = 'video-tour-gen-visual'
const START_TIMEOUT_MS = 120_000

const sh = (command, options) => spawnSync(command, { shell: true, stdio: 'inherit', ...options })
const quiet = { stdio: 'ignore' }

function stop() {
  sh(`docker rm -f ${NAME}`, quiet)
}

async function waitForServer() {
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      // The Playwright server answers a plain HTTP request once it listens.
      await fetch(`http://127.0.0.1:${PORT}/`)
      return true
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  return false
}

async function main() {
  stop()
  const started = sh(
    `docker run -d --rm --init --ipc=host --name ${NAME} -p 127.0.0.1:${PORT}:${PORT} ${IMAGE} ` +
      `npx -y playwright@${PLAYWRIGHT_VERSION} run-server --port ${PORT} --host 0.0.0.0`,
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
  if (started.status !== 0) return 1
  if (!(await waitForServer())) {
    console.error('The Playwright container did not start in time.')
    sh(`docker logs ${NAME}`)
    return 1
  }
  const args = process.argv.slice(2).join(' ')
  const { status } = sh(`pnpm --filter web e2e ${args}`, {
    env: { ...process.env, E2E_VISUAL_WS: `ws://127.0.0.1:${PORT}/` },
  })
  return status ?? 1
}

let code = 1
try {
  code = await main()
} finally {
  stop()
}
process.exit(code)
