import { describe, expect, it } from 'vitest'
import { buildSecurityHeaders } from './security-headers'

const directive = (csp: string, name: string) =>
  csp
    .split('; ')
    .find((d) => d.startsWith(`${name} `))
    ?.split(' ')
    .slice(1)

const origins = { supabaseUrl: 'https://abc.supabase.co/', apiUrl: 'https://api.example.test/v1' }

describe('buildSecurityHeaders', () => {
  it('allows the Supabase and API origins in connect-src and Supabase in img-src', () => {
    const csp = buildSecurityHeaders(origins)['Content-Security-Policy']!
    expect(directive(csp, 'connect-src')).toEqual([
      "'self'",
      'https://abc.supabase.co',
      'https://api.example.test',
    ])
    expect(directive(csp, 'img-src')).toContain('https://abc.supabase.co')
  })

  it('never allows eval, inline scripts or wasm eval, and locks the dangerous sinks', () => {
    const csp = buildSecurityHeaders(origins)['Content-Security-Policy']!
    expect(csp).not.toMatch(/unsafe-eval|unsafe-inline|wasm-unsafe-eval/)
    expect(directive(csp, 'script-src')).toEqual(["'self'"])
    expect(directive(csp, 'object-src')).toEqual(["'none'"])
    expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"])
    expect(directive(csp, 'worker-src')).toEqual(["'self'", 'blob:'])
    expect(csp).not.toMatch(/\bwss?:/)
  })

  it('sends the basic headers', () => {
    const headers = buildSecurityHeaders(origins)
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['X-Frame-Options']).toBe('DENY')
    expect(headers['Permissions-Policy']).toMatch(/camera=\(\)/)
    expect(headers['Permissions-Policy']).toMatch(/microphone=\(\)/)
  })

  it('falls back to self only when the env is missing or invalid', () => {
    for (const input of [undefined, { supabaseUrl: 'nope', apiUrl: '' }]) {
      const csp = buildSecurityHeaders(input)['Content-Security-Policy']!
      expect(directive(csp, 'connect-src')).toEqual(["'self'"])
    }
  })
})
