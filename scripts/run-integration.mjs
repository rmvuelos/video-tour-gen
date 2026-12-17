// Runs the backend `integration` tests against the running local Supabase stack.
// Usage: node scripts/run-integration.mjs "<supabase cmd>" "<compose cmd>" (the CI and verify:ci share it).
// Secrets travel only as process env (`-e NAME` without a value): never in arguments, files or output.
import process from 'node:process'
import { integrationEnv, readLocalStack, run } from './stack-env.mjs'

const [supabase = 'supabase', compose = 'docker compose'] = process.argv.slice(2)

const local = readLocalStack(supabase)
if (!local) {
  console.error('supabase status failed: is the stack running?')
  process.exit(1)
}
const env = integrationEnv(local)
const names = [...Object.keys(env), ...(process.env.CI ? ['CI'] : [])] // CI: missing env fails
const result = run(
  compose,
  [
    'run',
    '--rm',
    ...names.flatMap((name) => ['-e', name]),
    'backend',
    'pytest',
    '-m',
    'integration',
    '--no-cov',
  ],
  { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], env: { ...process.env, ...env } },
)
process.stdout.write(result.stdout ?? '')
// All-skipped or empty runs exit 0 or 5: only a run with passing tests counts.
if (result.status !== 0 || !/\d+ passed/.test(result.stdout ?? '')) {
  console.error('integration tests failed or no test passed')
  process.exit(1)
}
