// The local Supabase's URLs and keys, read from `supabase status` and handed on as process env.
// Shared by run-integration.mjs and e2e-stack.mjs. Nothing is written to disk or printed.
import { spawnSync } from 'node:child_process'
import process from 'node:process'

// No shell. On Windows `pnpm` is only a .cmd shim, which Node can run only through cmd.exe.
export function run(commandLine, args, options) {
  const parts = [...commandLine.split(' '), ...args]
  const [bin, ...rest] =
    process.platform === 'win32' && parts[0] === 'pnpm'
      ? ['cmd.exe', '/d', '/s', '/c', ...parts]
      : parts
  return spawnSync(bin, rest, options)
}

/** The `supabase status -o env` pairs, or null when the stack is not running. */
export function readLocalStack(supabase) {
  const status = run(supabase, ['status', '-o', 'env'], { encoding: 'utf8' })
  if (status.status !== 0) return null
  return Object.fromEntries(
    [...status.stdout.matchAll(/^(\w+)="(.*)"$/gm)].map(([, key, value]) => [key, value]),
  )
}

// The containers reach the host's published ports through host.docker.internal.
const toHost = (url) => url.replace('127.0.0.1', 'host.docker.internal')

/** Env for the api and worker containers. */
export function backendEnv(local) {
  return {
    DATABASE_URL: toHost(local.DB_URL),
    SUPABASE_URL: toHost(local.API_URL),
    SUPABASE_JWKS_URL: `${toHost(local.API_URL)}/auth/v1/.well-known/jwks.json`,
    SUPABASE_JWT_ISSUER: `${local.API_URL}/auth/v1`, // what the token's iss carries
    SUPABASE_SECRET_KEY: local.SECRET_KEY,
    SUPABASE_PUBLISHABLE_KEY: local.PUBLISHABLE_KEY,
  }
}

/** Env for the web build (the browser sees the stack on the host's own address). */
export function webEnv(local, apiUrl) {
  return {
    VITE_SUPABASE_URL: local.API_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: local.PUBLISHABLE_KEY,
    VITE_API_URL: apiUrl,
  }
}

// Shared by verify-ci.mjs and e2e-stack.mjs; keep the version in sync with the setup-cli step in ci.yml.
export const SUPABASE_CLI = 'pnpm dlx supabase@3.2.0'
export const SUPABASE_EXCLUDED =
  'studio,realtime,edge-runtime,imgproxy,logflare,vector,postgres-meta,supavisor,mailpit'
