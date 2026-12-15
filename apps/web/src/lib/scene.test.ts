import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readSceneJson } from '../test-scene-files'

const api = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), ...api }))

import { ApiRequestError } from './api'
import {
  SceneConflictError,
  SceneInvalidError,
  SceneNotApprovableError,
  SceneResponseError,
  approveScene,
  getSceneDraft,
  getSceneVersion,
  saveSceneDraft,
} from './scene'

const scene = readSceneJson('fixtures/valid/small-flat.json') as never
const fail = (status: number, code: string, details: unknown = null) =>
  new ApiRequestError(status, code, 'msg', details as never)

const statusOf = (call: Promise<unknown>) =>
  call.then(
    () => 'resolved',
    (e: unknown) => (e as ApiRequestError).status,
  )

beforeEach(() => {
  api.apiFetch.mockReset()
})

describe('getSceneDraft', () => {
  it('parses the draft and calls the scene endpoint', async () => {
    api.apiFetch.mockResolvedValue({ revision: 3, schema_version: '0.1.0', scene })
    const draft = await getSceneDraft('p 1')
    expect(draft).toMatchObject({ revision: 3, schema_version: '0.1.0' })
    expect(api.apiFetch).toHaveBeenCalledWith('/projects/p%201/scene', { signal: null })
  })

  it('returns null for the 404 scene_not_found (no draft yet)', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(404, 'scene_not_found')))
    await expect(getSceneDraft('p')).resolves.toBeNull()
  })

  it('keeps the generic 404 not_found as an error', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(404, 'not_found')))
    expect(await statusOf(getSceneDraft('p'))).toBe(404)
  })

  it('turns a network failure into the API error with status 0', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(0, 'network_error')))
    expect(await statusOf(getSceneDraft('p'))).toBe(0)
  })

  it.each([
    ['a body that is not an envelope', { nope: 1 }],
    ['a scene that does not validate', { revision: 1, schema_version: '0.1.0', scene: {} }],
    ['a negative revision', { revision: -1, schema_version: '0.1.0', scene }],
    ['no body', undefined],
  ])('rejects %s with a SceneResponseError', async (_name, body) => {
    api.apiFetch.mockResolvedValue(body)
    await expect(getSceneDraft('p')).rejects.toBeInstanceOf(SceneResponseError)
  })
})

const reject = (status: number, code: string, details?: unknown) =>
  api.apiFetch.mockImplementation(() => Promise.reject(fail(status, code, details)))

describe('saveSceneDraft', () => {
  it('PUTs the revision and the scene and returns the new revision and warnings', async () => {
    const warnings = [{ path: '/plan/calibration', code: 'area_kind_missing' }]
    api.apiFetch.mockResolvedValue({ revision: 4, warnings })
    await expect(saveSceneDraft('p', 3, scene)).resolves.toEqual({ revision: 4, warnings })
    expect(api.apiFetch).toHaveBeenCalledWith('/projects/p/scene', {
      method: 'PUT',
      body: { revision: 3, scene },
      signal: null,
    })
  })

  it.each(['revision_conflict', 'project_not_editable'] as const)(
    'maps the 409 %s to SceneConflictError with its code',
    async (code) => {
      reject(409, code)
      const error = await saveSceneDraft('p', 1, scene).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SceneConflictError)
      expect((error as SceneConflictError).code).toBe(code)
    },
  )

  it.each(['scene_invalid', 'invalid_json', 'validation_error'])(
    'maps the 422 %s to SceneInvalidError with the issues',
    async (code) => {
      const details = [
        { code: 'plan_not_found', message: 'No plan', path: '/plan/fileId' },
        { code: 'extra_forbidden', message: 'Extra', path: '/levels/0/walls/1' },
        { code: 'photo_not_found', message: 'No photo' },
      ]
      reject(422, code, details)
      const error = await saveSceneDraft('p', 1, scene).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(SceneInvalidError)
      expect((error as SceneInvalidError).issues).toEqual([
        { code: 'plan_not_found', message: 'No plan', path: '/plan/fileId' },
        { code: 'extra_forbidden', message: 'Extra', path: '/levels/0/walls/1' },
        { code: 'photo_not_found', message: 'No photo', path: null },
      ])
    },
  )

  it('keeps 413 and 404 as the API error', async () => {
    reject(413, 'scene_too_large')
    expect(await statusOf(saveSceneDraft('p', 1, scene))).toBe(413)
    reject(404, 'not_found')
    expect(await statusOf(saveSceneDraft('p', 1, scene))).toBe(404)
  })

  it.each([{ revision: 'x', warnings: [] }, { revision: 1 }, { revision: 1, warnings: [{}] }])(
    'rejects a malformed answer %j',
    async (body) => {
      api.apiFetch.mockResolvedValue(body)
      await expect(saveSceneDraft('p', 1, scene)).rejects.toBeInstanceOf(SceneResponseError)
    },
  )
})

describe('approveScene', () => {
  const created = { version: 2, approved_at: '2026-12-15T10:00:00Z', warnings: [] }

  it('POSTs the revision and returns the version and warnings', async () => {
    api.apiFetch.mockResolvedValue(created)
    await expect(approveScene('p', 5)).resolves.toEqual(created)
    expect(api.apiFetch).toHaveBeenCalledWith('/projects/p/scene/approve', {
      method: 'POST',
      body: { revision: 5 },
      signal: null,
    })
  })

  it('maps the 422 approval_blocked to SceneNotApprovableError with the pending paths', async () => {
    reject(422, 'approval_blocked', [
      { code: 'low_confidence', message: 'Review it', path: '/levels/0/walls/0' },
    ])
    const error = await approveScene('p', 5).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SceneNotApprovableError)
    expect((error as SceneNotApprovableError).issues).toEqual([
      { code: 'low_confidence', message: 'Review it', path: '/levels/0/walls/0' },
    ])
  })

  it.each([
    'revision_conflict',
    'already_approved',
    'project_not_editable',
    'version_limit',
  ] as const)('maps the 409 %s to SceneConflictError with its code', async (code) => {
    reject(409, code)
    const error = await approveScene('p', 5).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SceneConflictError)
    expect((error as SceneConflictError).code).toBe(code)
  })

  it('keeps a 413 body_too_large as the API error', async () => {
    reject(413, 'body_too_large')
    expect(await statusOf(approveScene('p', 5))).toBe(413)
  })

  it('keeps a 404 as the API error and rejects a malformed answer', async () => {
    reject(404, 'not_found')
    expect(await statusOf(approveScene('p', 5))).toBe(404)
    api.apiFetch.mockResolvedValue({ version: 0 })
    await expect(approveScene('p', 5)).rejects.toBeInstanceOf(SceneResponseError)
  })
})

describe('getSceneVersion', () => {
  it.each([[3], ['latest' as const]])('reads version %s', async (which) => {
    api.apiFetch.mockResolvedValue({
      version: 3,
      schema_version: '0.1.0',
      approved_at: '2026-12-15T10:00:00Z',
      scene,
    })
    await expect(getSceneVersion('p', which)).resolves.toMatchObject({ version: 3 })
    expect(api.apiFetch).toHaveBeenCalledWith(`/projects/p/scene/versions/${which}`, {
      signal: null,
    })
  })

  it('rejects a version with an invalid scene', async () => {
    api.apiFetch.mockResolvedValue({
      version: 1,
      schema_version: '0.1.0',
      approved_at: 'x',
      scene: 1,
    })
    await expect(getSceneVersion('p', 1)).rejects.toBeInstanceOf(SceneResponseError)
  })

  it('passes a 404 through', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(404, 'not_found')))
    expect(await getSceneVersion('p', 'latest').catch((e: unknown) => e)).toHaveProperty(
      'status',
      404,
    )
  })
})

describe('error mapping edges', () => {
  it('lets a 422 validation_error on approve pass as the API error', async () => {
    reject(422, 'validation_error', [{ code: 'missing', message: 'm', path: '/revision' }])
    const error = await approveScene('p', 5).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(SceneNotApprovableError)
    expect(error).toBeInstanceOf(ApiRequestError)
  })

  it('lets an unknown 422 on save pass as the API error', async () => {
    reject(422, 'something_else')
    const error = await saveSceneDraft('p', 1, scene).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(SceneInvalidError)
    expect(error).toBeInstanceOf(ApiRequestError)
  })

  it('keeps the code on the typed 422 errors', async () => {
    reject(422, 'scene_invalid', [])
    const invalid = await saveSceneDraft('p', 1, scene).catch((e: unknown) => e)
    expect((invalid as SceneInvalidError).code).toBe('scene_invalid')
    reject(422, 'approval_blocked', [])
    const blocked = await approveScene('p', 5).catch((e: unknown) => e)
    expect((blocked as SceneNotApprovableError).code).toBe('approval_blocked')
  })

  it('keeps the cause of a malformed answer', async () => {
    api.apiFetch.mockResolvedValue({ nope: 1 })
    const error = await getSceneDraft('p').catch((e: unknown) => e)
    expect((error as SceneResponseError).cause).toBeDefined()
  })

  it.each([
    ['scene_not_found', 404],
    ['rate_limited', 429],
  ])('lets %s (%i) pass on save and approve', async (code, status) => {
    reject(status, code)
    expect(await statusOf(saveSceneDraft('p', 1, scene))).toBe(status)
    expect(await statusOf(approveScene('p', 1))).toBe(status)
  })

  it('lets an AbortError pass unmapped', async () => {
    const abort = new DOMException('aborted', 'AbortError')
    api.apiFetch.mockImplementation(() => Promise.reject(abort))
    await expect(getSceneDraft('p')).rejects.toBe(abort)
    await expect(saveSceneDraft('p', 1, scene)).rejects.toBe(abort)
    await expect(approveScene('p', 1)).rejects.toBe(abort)
    await expect(getSceneVersion('p', 1)).rejects.toBe(abort)
  })

  it('encodes the project id in all four calls', async () => {
    api.apiFetch.mockResolvedValue({})
    const id = 'a/b?c'
    await getSceneDraft(id).catch(() => undefined)
    await saveSceneDraft(id, 1, scene).catch(() => undefined)
    await approveScene(id, 1).catch(() => undefined)
    await getSceneVersion(id, 'latest').catch(() => undefined)
    const paths = api.apiFetch.mock.calls.map(([path]) => path as string)
    expect(paths).toEqual([
      '/projects/a%2Fb%3Fc/scene',
      '/projects/a%2Fb%3Fc/scene',
      '/projects/a%2Fb%3Fc/scene/approve',
      '/projects/a%2Fb%3Fc/scene/versions/latest',
    ])
  })

  it.each([0, -1, 1.5, Number.NaN, 2 ** 53])(
    'rejects the version %s with a RangeError and no request',
    async (n) => {
      await expect(getSceneVersion('p', n)).rejects.toBeInstanceOf(RangeError)
      expect(api.apiFetch).not.toHaveBeenCalled()
    },
  )
})
