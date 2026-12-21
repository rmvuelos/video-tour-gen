import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { makePng } from './make-png'

// A tiny stateful backend for the project page at step 02: the files, the draft and its revision,
// the project status and the approval. Supabase auth and the API are mocked in the browser.
const SUPABASE_URL = 'http://127.0.0.1:55421'
const API = 'http://127.0.0.1:58000'
const SESSION_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}
const SESSION = {
  access_token: 'e2e-access-token',
  refresh_token: 'e2e-refresh-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: 4_000_000_000,
  user: { id: 'u1', email: 'adri.martin@example.test', aud: 'authenticated' },
}
const THUMB = makePng(112, [200, 140, 80])
// the full derivative of the plan has the shape of the plan, not of a thumbnail
const PLAN_WIDTH_PX = 2400
const PLAN_HEIGHT_PX = 1200
const PLAN_IMAGE = makePng(PLAN_WIDTH_PX / 10, [200, 140, 80], PLAN_HEIGHT_PX / 10)
const FIXTURE = new URL('../../../../shared/scene/fixtures/valid/small-flat.json', import.meta.url)

type SceneJson = {
  plan: { fileId: string; widthPx: number; heightPx: number }
  photos: { fileId: string }[]
}
/** The small flat of the shared fixtures, a fresh copy each time. */
const smallFlatJson = (): SceneJson & Record<string, unknown> =>
  JSON.parse(readFileSync(FIXTURE, 'utf8'))

/** The small flat with every model-read datum confirmed: nothing to review, ready to approve. */
export const cleanFlatJson = (): SceneJson & Record<string, unknown> =>
  JSON.parse(readFileSync(FIXTURE, 'utf8'), (_key, value: unknown) =>
    value !== null && typeof value === 'object' && 'source' in value && 'confidence' in value
      ? { source: 'user' }
      : value,
  )

export type Step02Options = {
  status?: 'ready' | 'preflight' | 'approved' | 'analyzing'
  /** The draft the project opens with; null is a project nobody analysed. */
  draft?: Record<string, unknown> | null
  /** The answer to a save: stored, or a 409. */
  save?: 'store' | 'conflict' | 'not_editable'
  /** The answer to approve: stored, or what blocks it. */
  approve?: 'store' | 'blocked'
  /** `analyzing` only: the reads of the project that still say so before it turns `ready`. */
  analyzingReads?: number
  /** `analyzing` only: what the analyze job says; `stale` is a stuck one. */
  analyzeJob?: 'running' | 'stale'
  /** The answer to skip: 204, or 409 `job_not_stuck` (the project turns `ready` either way). */
  skip?: 'ok' | 'not_stuck'
  /** What the classifier saw in each photo, in order (null: nothing); none by default. */
  hints?: ({ type: string; confidence: number } | null)[]
}

type Step02Seen = {
  puts: { revision: number; scene: Record<string, unknown> }[]
  approves: number
  skips: number
}

const ID = {
  plan: smallFlatJson().plan.fileId,
  photos: smallFlatJson().photos.map((p) => p.fileId),
}

export async function mockStep02(page: Page, options: Step02Options = {}) {
  const { save = 'store', approve = 'store', analyzeJob = 'running', skip = 'ok' } = options
  let analyzingReads = options.analyzingReads ?? Infinity
  let status = options.status ?? 'preflight'
  let draft = options.draft === undefined ? smallFlatJson() : options.draft
  let revision = draft ? 1 : 0
  let version = status === 'approved' ? 1 : 0
  const seen: Step02Seen = { puts: [], approves: 0, skips: 0 }
  await page.addInitScript(
    ([key, session]) => localStorage.setItem(key as string, JSON.stringify(session)),
    [SESSION_KEY, SESSION],
  )
  const thumb = (id: string) => `${SUPABASE_URL}/storage/v1/object/sign/thumbs/${id}/thumb.jpg?t=1`
  await page.route(`${SUPABASE_URL}/storage/v1/object/sign/thumbs/**`, (route) =>
    route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: THUMB }),
  )
  await page.route(`${SUPABASE_URL}/storage/v1/object/sign/derived/**`, (route) =>
    route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: PLAN_IMAGE }),
  )
  await page.route(`${API}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const { pathname } = url
    const method = request.method()
    const json = (code: number, body?: object) =>
      route.fulfill({
        status: code,
        headers: CORS,
        ...(body && { contentType: 'application/json', body: JSON.stringify(body) }),
      })
    const error = (code: number, key: string, details?: object[]) =>
      json(code, { error: { code: key, message: key, ...(details && { details }) } })
    if (method === 'OPTIONS') return json(204)
    if (pathname === '/projects/p1' && method === 'GET') {
      if (status === 'analyzing' && analyzingReads-- <= 0) status = 'ready'
      return json(200, {
        id: 'p1',
        name: 'Arles bedroom',
        status,
        area_m2: 32,
        area_kind: 'useful',
        description: null,
        created_at: '2026-11-20T10:00:00Z',
      })
    }
    if (pathname === '/projects/p1/files' && method === 'GET') {
      const file = (id: string, kind: string, name: string) => ({
        id,
        kind,
        filename: name,
        size: 1000,
        mime: 'image/png',
        status: 'valid',
        error_code: null,
        page_index: null,
        thumb_url: thumb(id),
        plan_url:
          kind === 'plan'
            ? `${SUPABASE_URL}/storage/v1/object/sign/derived/${id}/main.png?t=1`
            : null,
        room_hint: kind === 'photo' ? (options.hints?.[ID.photos.indexOf(id)] ?? null) : null,
      })
      return json(200, {
        files: [
          file(ID.plan, 'plan', 'plan.png'),
          ...ID.photos.map((id, i) => file(id, 'photo', `photo-${i + 1}.png`)),
        ],
      })
    }
    if (pathname === '/projects/p1/jobs/latest' && url.searchParams.get('type') === 'analyze') {
      return json(200, {
        id: 'j2',
        project_id: 'p1',
        status: 'running',
        error_code: null,
        attempts: 1,
        stale: analyzeJob === 'stale',
        files: [],
      })
    }
    if (pathname === '/projects/p1/jobs/analyze/skip' && method === 'POST') {
      seen.skips += 1
      status = 'ready'
      return skip === 'ok' ? json(204) : error(409, 'job_not_stuck')
    }
    if (pathname === '/projects/p1/jobs/latest') {
      const files = [
        { id: ID.plan, kind: 'plan', status: 'valid', error_code: null, width: 2400, height: 1200 },
        ...ID.photos.map((id) => ({
          id,
          kind: 'photo',
          status: 'valid',
          error_code: null,
          width: 800,
          height: 600,
        })),
      ]
      return json(200, { id: 'j1', project_id: 'p1', status: 'done', error_code: null, files })
    }
    if (pathname === '/projects/p1/scene' && method === 'GET') {
      return draft
        ? json(200, { revision, schema_version: '0.1.0', scene: draft })
        : error(404, 'scene_not_found')
    }
    if (pathname === '/projects/p1/scene' && method === 'PUT') {
      const body = request.postDataJSON() as { revision: number; scene: Record<string, unknown> }
      seen.puts.push(body)
      if (save === 'conflict') return error(409, 'revision_conflict')
      if (save === 'not_editable') return error(409, 'project_not_editable')
      draft = body.scene
      revision += 1
      status = 'preflight'
      return json(200, { revision, warnings: [] })
    }
    if (pathname === '/projects/p1/scene/approve' && method === 'POST') {
      seen.approves += 1
      if (approve === 'blocked') {
        return error(422, 'approval_blocked', [
          { code: 'no_rooms', message: 'no rooms', path: '/levels/0/rooms' },
        ])
      }
      version += 1
      status = 'approved'
      return json(201, { version, approved_at: '2026-12-16T10:00:00Z', warnings: [] })
    }
    if (pathname.startsWith('/projects/p1/scene/versions/') && method === 'GET') {
      return draft && version > 0
        ? json(200, {
            version,
            schema_version: '0.1.0',
            approved_at: '2026-12-16T10:00:00Z',
            scene: draft,
          })
        : error(404, 'not_found')
    }
    return error(404, 'not_found')
  })
  return seen
}

/** The clean small flat with no rooms (or its rooms, with `keepRooms`) and no photo in a room: the draft the classifier fills in. */
export const bareFlatJson = (keepRooms = false) => {
  const scene = cleanFlatJson() as ReturnType<typeof cleanFlatJson> & {
    levels: { rooms: unknown[] }[]
    photos: Record<string, unknown>[]
  }
  if (!keepRooms) scene.levels[0]!.rooms = []
  scene.photos = scene.photos.map(({ fileId }) => ({
    fileId,
    roomId: null,
    assignmentProv: { source: 'default' },
  }))
  return scene
}
