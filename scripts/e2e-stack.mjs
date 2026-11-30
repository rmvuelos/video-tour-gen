// Real end-to-end run: local Supabase + api + worker + redis (Docker) and the production web build,
// driven by the `@stack` Playwright specs. Tears down what it started, also when the run fails.
// Usage: node scripts/e2e-stack.mjs ["<supabase cmd>"]  (default: pnpm dlx supabase@3.2.0)
// Secrets travel only as process env: never in arguments, files or output.
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { backendEnv, readLocalStack, run, webEnv } from './stack-env.mjs'

const supabase = process.argv[2] ?? 'pnpm dlx supabase@3.2.0'
const API_PORT = 58000
const START_TIMEOUT_MS = 180_000
const compose =
  'docker compose -p video-tour-gen-e2e -f infra/docker-compose.yml -f infra/docker-compose.e2e.yml'
const EXCLUDED =
  'studio,realtime,edge-runtime,imgproxy,logflare,vector,postgres-meta,supavisor,mailpit'

const sh = (command, options) => spawnSync(command, { shell: true, stdio: 'inherit', ...options })

let startedSupabase = false
let env = {}

function teardown() {
  console.log('\n=== teardown ===')
  sh(`${compose} down --volumes --remove-orphans`, { stdio: 'ignore' })
  if (startedSupabase) sh(`${supabase} stop --no-backup`, { stdio: 'ignore' })
}

async function waitForApi() {
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${API_PORT}/health`)).ok) return true
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  return false
}

async function main() {
  let local = readLocalStack(supabase)
  if (!local) {
    console.log('=== supabase start ===')
    if (sh(`${supabase} start -x ${EXCLUDED}`).status !== 0) return 1
    startedSupabase = true
    local = readLocalStack(supabase)
    if (!local) return 1
  }
  env = { ...process.env, ...backendEnv(local), ...webEnv(local, `http://127.0.0.1:${API_PORT}`) }

  console.log('\n=== api + worker + redis ===')
  if (sh(`${compose} up -d --build api worker`, { env }).status !== 0) return 1
  if (!(await waitForApi())) {
    console.error('the api did not answer /health in time')
    sh(`${compose} logs --tail 50 api worker`, { env })
    return 1
  }

  console.log('\n=== playwright @stack ===')
  // Windows uses the system Edge (playwright.config.ts); elsewhere install Chromium.
  if (process.platform !== 'win32') {
    if (sh('pnpm --filter web exec playwright install chromium').status !== 0) return 1
  }
  const test = run('pnpm', ['--filter', 'web', 'e2e'], {
    stdio: 'inherit',
    env: { ...env, E2E_SUPABASE: '1' },
  })
  return test.status === 0 ? 0 : 1
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    teardown()
    process.exit(130)
  })
}
let code = 1
try {
  code = await main()
} finally {
  teardown()
}
process.exit(code)
