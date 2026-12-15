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

  it('passes a 404 through as the API error', async () => {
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

describe('saveSceneDraft', () => {
  it('PUTs the revision and the scene and returns the new revision', async () => {
    api.apiFetch.mockResolvedValue({ revision: 4, schema_version: '0.1.0' })
    await expect(saveSceneDraft('p', 3, scene)).resolves.toEqual({
      revision: 4,
      schema_version: '0.1.0',
    })
    expect(api.apiFetch).toHaveBeenCalledWith('/projects/p/scene', {
      method: 'PUT',
      body: { revision: 3, scene },
      signal: null,
    })
  })

  it('maps 409 to SceneConflictError', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(409, 'revision_conflict')))
    await expect(saveSceneDraft('p', 1, scene)).rejects.toBeInstanceOf(SceneConflictError)
  })

  it('maps 422 to SceneInvalidError with the path and code of each issue', async () => {
    const details = [
      { code: 'too_big', message: 'Too big', path: 'levels.0.walls.1.thicknessM' },
      { code: 'unknown_ref', message: 'No such room' },
    ]
    api.apiFetch.mockImplementation(() => Promise.reject(fail(422, 'invalid_scene', details)))
    const error = await saveSceneDraft('p', 1, scene).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SceneInvalidError)
    expect((error as SceneInvalidError).issues).toEqual([
      { code: 'too_big', message: 'Too big', path: 'levels.0.walls.1.thicknessM' },
      { code: 'unknown_ref', message: 'No such room', path: null },
    ])
  })

  it('keeps 413 as the API error', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(413, 'payload_too_large')))
    expect(await saveSceneDraft('p', 1, scene).catch((e: unknown) => e)).toHaveProperty(
      'status',
      413,
    )
  })

  it('rejects a malformed answer', async () => {
    api.apiFetch.mockResolvedValue({ revision: 'x' })
    await expect(saveSceneDraft('p', 1, scene)).rejects.toBeInstanceOf(SceneResponseError)
  })
})

describe('approveScene', () => {
  const version = {
    version: 2,
    schema_version: '0.1.0',
    approved_at: '2026-12-15T10:00:00Z',
    scene,
  }

  it('POSTs the revision and parses the created version', async () => {
    api.apiFetch.mockResolvedValue(version)
    await expect(approveScene('p', 5)).resolves.toMatchObject({ version: 2 })
    expect(api.apiFetch).toHaveBeenCalledWith('/projects/p/scene/approve', {
      method: 'POST',
      body: { revision: 5 },
      signal: null,
    })
  })

  it('maps 422 to SceneNotApprovableError with the pending paths', async () => {
    api.apiFetch.mockRejectedValue(
      fail(422, 'not_approvable', [{ code: 'needs_review', message: 'Review it', path: 'a.b' }]),
    )
    const error = await approveScene('p', 5).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SceneNotApprovableError)
    expect((error as SceneNotApprovableError).issues[0]).toMatchObject({ path: 'a.b' })
  })

  it('maps 409 to SceneConflictError', async () => {
    api.apiFetch.mockImplementation(() => Promise.reject(fail(409, 'revision_conflict')))
    await expect(approveScene('p', 5)).rejects.toBeInstanceOf(SceneConflictError)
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
