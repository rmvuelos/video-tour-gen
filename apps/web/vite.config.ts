import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { buildSecurityHeaders } from './src/lib/security-headers.ts'
import { viewerBundle } from './vite-viewer-plugin.ts'

// verify:ci and the CI must not pick up a developer's apps/web/.env.local.
const envDir = process.env['IGNORE_LOCAL_ENV'] ? import.meta.dirname + '/src' : import.meta.dirname

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, 'VITE_')
  return {
    plugins: [react(), tailwindcss(), viewerBundle()],
    envDir,
    // Only `preview` (the production build, which e2e and the visual regression use): in `dev` Vite
    // injects inline <style> tags and an HMR websocket, which this CSP would block.
    preview: {
      headers: buildSecurityHeaders({
        supabaseUrl: env['VITE_SUPABASE_URL'],
        apiUrl: env['VITE_API_URL'],
      }),
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      coverage: {
        provider: 'v8',
        // The 80 % gate only covers the pure logic in src/lib. Thresholds are evaluated over the
        // files matching `include`: an empty lib passes, and it applies as soon as files appear.
        include: ['src/lib/**/*.{ts,tsx}'],
        exclude: ['**/*.test.*'],
        reporter: ['text', 'lcov'],
        thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
      },
    },
  }
})
