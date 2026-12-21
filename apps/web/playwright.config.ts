import { defineConfig } from '@playwright/test'

// E2E_PORT lets a second run coexist with another preview on 4173.
const PORT = Number(process.env['E2E_PORT'] ?? 4173)
// `pnpm e2e:visual` (scripts/e2e-visual.mjs) runs only the @visual specs, in a Linux Chromium that
// is a Playwright server in a pinned container: the same pixels on every machine and in CI.
const VISUAL_WS = process.env['E2E_VISUAL_WS']

export default defineConfig({
  testDir: './e2e',
  // `pnpm e2e:stack` (E2E_SUPABASE) runs only the real-stack specs; the normal e2e skips them.
  ...(process.env['E2E_SUPABASE']
    ? { grep: /@stack/ }
    : VISUAL_WS
      ? { grep: /@visual/ }
      : { grepInvert: /@stack|@visual/ }),
  // One retry in CI for the visual specs only: a flaky render must not fail the job on its own.
  retries: VISUAL_WS && process.env['CI'] ? 1 : 0,
  // No platform suffix: the baselines are Linux ones and are checked in as such.
  snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}{ext}',
  use: {
    // E2E_COLOR_SCHEME=dark renders the specs (and the DESIGN_SHOTS_DIR captures) in the dark theme.
    colorScheme: process.env['E2E_COLOR_SCHEME'] === 'dark' ? 'dark' : 'light',
    // A trace would record the bearer tokens of the real stack.
    trace: 'off',
    baseURL: `http://127.0.0.1:${PORT}`,
    // Windows dev machines use the system Edge so no browser download is needed.
    channel: process.platform === 'win32' && !VISUAL_WS ? 'msedge' : undefined,
    // The container's browser reaches the preview server of this machine through the runner.
    ...(VISUAL_WS && {
      connectOptions: { wsEndpoint: VISUAL_WS, exposeNetwork: '<loopback>' },
      // Dates and number formats must not depend on the host.
      locale: 'en-US',
      timezoneId: 'UTC',
    }),
  },
  webServer: {
    command: `pnpm build --mode e2e && pnpm preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    // Fake origins for the specs that mock Supabase and the API in the browser; against a real
    // Supabase (E2E_SUPABASE) the build must use the real VITE_* values instead.
    env: process.env['E2E_SUPABASE']
      ? {}
      : {
          VITE_SUPABASE_URL: 'http://127.0.0.1:55421',
          VITE_SUPABASE_PUBLISHABLE_KEY: 'e2e-key',
          VITE_API_URL: 'http://127.0.0.1:58000',
        },
    // A stale preview would serve a build with the wrong VITE_* values.
    reuseExistingServer: !process.env['CI'] && !process.env['E2E_SUPABASE'],
    timeout: 120_000,
  },
})
