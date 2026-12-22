/**
 * Single source of truth for the security headers of the web app.
 *
 * Today `vite preview` (vite.config.ts) serves them, so the e2e and the visual regression run
 * against the real CSP. Phase H (hosting): when the production host is chosen, its configuration
 * (Netlify `_headers`, Vercel `vercel.json`, nginx, ...) must be GENERATED from this module, never
 * written by hand, so there is one policy. The session lives in localStorage: the CSP is the
 * defence against an XSS reading it.
 */

export type SecurityHeaderOrigins = {
  /** VITE_SUPABASE_URL */
  supabaseUrl?: string | undefined
  /** VITE_API_URL */
  apiUrl?: string | undefined
}

/** The origin of a URL, or undefined when it is missing or not a URL (a build without env). */
function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

const unique = (values: (string | undefined)[]): string[] => [
  ...new Set(values.filter((v): v is string => !!v)),
]

export function buildSecurityHeaders({ supabaseUrl, apiUrl }: SecurityHeaderOrigins = {}): Record<
  string,
  string
> {
  const supabase = originOf(supabaseUrl)
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    // 'self' only: the production CSS is an extracted file, and React/R3F set style props through
    // the CSSOM (element.style), which style-src does not block. No 'unsafe-inline' needed.
    'style-src': ["'self'"],
    // Signed thumbnails and the plan derivative come from Supabase Storage; data: and blob: are
    // inlined assets and the object URLs of local previews.
    'img-src': unique(["'self'", 'data:', 'blob:', supabase]),
    // Auth, Storage (signed PUT uploads) and the API. No realtime is used, so no ws/wss.
    'connect-src': unique(["'self'", supabase, originOf(apiUrl)]),
    // pdf.js worker (a same-origin asset; blob: for its fallback). No 'wasm-unsafe-eval': pdf.js
    // runs without wasmUrl (JS decoders) and three/R3F and the GLB/ZIP export use no wasm.
    'worker-src': ["'self'", 'blob:'],
    'font-src': ["'self'", 'data:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  }
  return {
    'Content-Security-Policy': Object.entries(directives)
      .map(([name, sources]) => `${name} ${sources.join(' ')}`)
      .join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // Fallback of frame-ancestors for old browsers.
    'X-Frame-Options': 'DENY',
    'Permissions-Policy':
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
  }
}
