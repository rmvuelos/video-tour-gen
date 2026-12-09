// Visual regression run: a Playwright server in the official Linux image renders the @visual specs,
// the runner on this machine drives it (see apps/web/playwright.config.ts). Same pixels everywhere.
// Usage: node scripts/e2e-visual.mjs [playwright args, e.g. --update-snapshots]
// The container has its own name and an ephemeral port, and is removed on exit and on SIGINT/SIGTERM.
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

// The tag equals the exact @playwright/test version; the digest pins the image contents.
const IMAGE =
  'mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579'
const CONTAINER_PORT = 3100
const START_TIMEOUT_MS = 120_000
const FETCH_TIMEOUT_MS = 2_000
const serverDir = fileURLToPath(new URL('./visual-server', import.meta.url))
const name = `video-tour-gen-visual-${process.pid}`

const read = (url) => JSON.parse(readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8'))

// The image tag, the server package and @playwright/test must be the same version.
function assertVersions() {
  const test = read('../apps/web/package.json').devDependencies['@playwright/test']
  const server = read('./visual-server/package.json').dependencies.playwright
  if (test !== server || !IMAGE.includes(`:v${test}-`)) {
    throw new Error(
      `Playwright versions differ: @playwright/test ${test}, visual-server ${server}, image ${IMAGE}`,
    )
  }
}

const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8' })
const running = () => docker('inspect', '-f', '{{.State.Running}}', name).stdout.trim() === 'true'

function cleanup() {
  docker('rm', '-f', name)
}

async function waitForServer(url) {
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (!running()) return false
    try {
      // The Playwright server answers a plain HTTP request once it listens.
      await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      return true
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  return false
}

// npm_execpath is pnpm's own script when run through pnpm: no shell needed, also on Windows.
function runPlaywright(args, env) {
  const exec = process.env.npm_execpath
  const pnpm = !exec
    ? ['pnpm', []]
    : /\.[cm]?js$/.test(exec)
      ? [process.execPath, [exec]]
      : [exec, []] // a standalone pnpm binary
  return new Promise((resolve) => {
    const child = spawn(pnpm[0], [...pnpm[1], '--filter', 'web', 'e2e', ...args], {
      stdio: 'inherit',
      env: { ...process.env, ...env },
    })
    child.on('close', (status) => resolve(status ?? 1))
    child.on('error', () => resolve(1))
  })
}

async function main() {
  assertVersions()
  const secret = randomUUID()
  // Dropped capabilities and a non-root user: Playwright launches Chromium with --no-sandbox anyway.
  // `npm ci` installs exactly what the lockfile says, without running install scripts.
  const launched = docker(
    ...['run', '-d', '--init', '--ipc=host', '--name', name, '--user', 'pwuser'],
    ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
    ...['-p', `127.0.0.1::${CONTAINER_PORT}`, '-v', `${serverDir}:/src:ro`, IMAGE],
    ...[
      'sh',
      '-c',
      'cp /src/package*.json /tmp/ && cd /tmp && npm ci --ignore-scripts --no-audit && ' +
        `exec npx --no-install playwright run-server --port ${CONTAINER_PORT} --host 0.0.0.0 --path /${secret}`,
    ],
  )
  if (launched.status !== 0) {
    console.error(launched.stderr)
    return 1
  }
  const mapped = docker('port', name, `${CONTAINER_PORT}/tcp`).stdout.trim().split('\n')[0]
  const hostPort = mapped.slice(mapped.lastIndexOf(':') + 1)
  const wsEndpoint = `ws://127.0.0.1:${hostPort}/${secret}`
  if (!(await waitForServer(`http://127.0.0.1:${hostPort}/${secret}`))) {
    console.error('The Playwright container did not start (or died). Its logs:')
    console.error(docker('logs', name).stdout, docker('logs', name).stderr)
    return 1
  }
  return runPlaywright(process.argv.slice(2), { E2E_VISUAL_WS: wsEndpoint })
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    cleanup()
    process.exit(130)
  })
}

let code = 1
try {
  code = await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
} finally {
  cleanup()
}
process.exit(code)
