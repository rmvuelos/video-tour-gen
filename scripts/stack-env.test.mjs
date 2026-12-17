import assert from 'node:assert/strict'
import { test } from 'node:test'
import { integrationEnv } from './stack-env.mjs'

const local = {
  API_URL: 'http://127.0.0.1:55421',
  DB_URL: 'postgresql://postgres:test-pass@127.0.0.1:55422/postgres',
  SECRET_KEY: 'test-secret',
  PUBLISHABLE_KEY: 'test-key',
}

test('integrationEnv reaches Supabase through its Docker network aliases', () => {
  const env = integrationEnv(local)
  assert.equal(env.SUPABASE_URL, 'http://api.supabase.internal:8000')
  assert.equal(
    env.SUPABASE_JWKS_URL,
    'http://api.supabase.internal:8000/auth/v1/.well-known/jwks.json',
  )
  assert.equal(
    env.DATABASE_URL,
    'postgresql://postgres:test-pass@db.supabase.internal:5432/postgres',
  )
})

test('integrationEnv keeps the public issuer and the keys', () => {
  const env = integrationEnv(local)
  assert.equal(env.SUPABASE_JWT_ISSUER, 'http://127.0.0.1:55421/auth/v1')
  assert.equal(env.SUPABASE_SECRET_KEY, 'test-secret')
  assert.equal(env.SUPABASE_PUBLISHABLE_KEY, 'test-key')
})
