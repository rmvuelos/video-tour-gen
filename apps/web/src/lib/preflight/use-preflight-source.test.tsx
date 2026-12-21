import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../api'
import { cleanFlat, smallFlat } from './test-scene'

const api = vi.hoisted(() => ({
  getSceneDraft: vi.fn(),
  listFiles: vi.fn(),
  getLatestJob: vi.fn(),
  getSceneVersion: vi.fn(),
}))
vi.mock('../scene', () => ({
  getSceneDraft: api.getSceneDraft,
  getSceneVersion: api.getSceneVersion,
}))
vi.mock('../uploads', () => ({ listFiles: api.listFiles, getLatestJob: api.getLatestJob }))

import { usePreflightSource } from './use-preflight-source'

const PLAN = '3a1f0c52-7b9e-4d21-8c6a-1e5b9f0d2a10'
const PHOTO = '6f1c2a9e-3b7d-4c1e-9a52-0d8e4b7f1a01'
const file = (id: string, kind: 'plan' | 'photo', over: object = {}) => ({
  id,
  kind,
  status: 'valid',
  thumb_url: `https://signed.test/${id}?t=1`,
  plan_url: null,
  room_hint: null,
  ...over,
})
const job = {
  files: [
    { id: PLAN, kind: 'plan', status: 'valid', width: 2400, height: 1200 },
    { id: PHOTO, kind: 'photo', status: 'valid', width: 800, height: 600 },
  ],
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.listFiles.mockResolvedValue({ files: [file(PLAN, 'plan'), file(PHOTO, 'photo')] })
  api.getLatestJob.mockResolvedValue(job)
  api.getSceneVersion.mockRejectedValue(new ApiRequestError(404, 'not_found', 'Not found.'))
})

describe('usePreflightSource', () => {
  it('opens the draft and signs the plan and the photo thumbnails', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 3, schema_version: '0.1.0', scene: smallFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    expect(result.current.source).toBeNull()
    await waitFor(() => expect(result.current.source).not.toBeNull())
    expect(result.current.source).toMatchObject({
      revision: 3,
      scene: smallFlat,
      fresh: false,
      planUrl: `https://signed.test/${PLAN}?t=1`,
      photoThumbs: { [PHOTO]: `https://signed.test/${PHOTO}?t=1` },
    })
    expect(api.getLatestJob).not.toHaveBeenCalled()
  })

  it('reads the hints of the valid photos, and none for a photo the classifier could not read', async () => {
    const OTHER = '9b2d4e71-0c3a-4f8b-b6d5-2a7e9c1f3b02'
    api.getSceneDraft.mockResolvedValue(null)
    api.getLatestJob.mockResolvedValue(job)
    const hint = { type: 'kitchen', confidence: 0.82 }
    api.listFiles.mockResolvedValue({
      files: [
        file(PLAN, 'plan', { room_hint: hint }), // only photos have hints
        file(PHOTO, 'photo', { room_hint: hint }),
        file(OTHER, 'photo'),
      ],
    })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    expect(result.current.source).toMatchObject({ photoHints: { [PHOTO]: hint } })
    expect(Object.keys((result.current.source as { photoHints: object }).photoHints)).toEqual([
      PHOTO,
    ])
  })

  it('makes the first draft from the plan and photos of the ingest when there is none', async () => {
    api.getSceneDraft.mockResolvedValue(null)
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    const source = result.current.source
    expect(source).toMatchObject({ revision: 0, fresh: true })
    if (source === null || source === 'failed') throw new Error('not loaded')
    expect(source.scene.plan).toMatchObject({ fileId: PLAN, widthPx: 2400, heightPx: 1200 })
    expect(source.scene.photos.map((p) => p.fileId)).toEqual([PHOTO])
  })

  it('fails when there is no draft and no plan to start from', async () => {
    api.getSceneDraft.mockResolvedValue(null)
    api.getLatestJob.mockResolvedValue({ files: [] })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).toBe('failed'))
  })

  it('fails on a network error and reads everything again on reload, still showing the failure', async () => {
    api.getSceneDraft.mockRejectedValueOnce(new Error('offline'))
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).toBe('failed'))
    act(() => result.current.reload())
    expect(result.current).toMatchObject({ source: 'failed', reading: true })
    await waitFor(() => expect(result.current.source).toMatchObject({ revision: 1 }))
    expect(result.current.reading).toBe(false)
  })

  it('empties the source on reload while it holds a draft, so the editor starts over', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    api.getSceneDraft.mockResolvedValue({ revision: 2, schema_version: '0.1.0', scene: smallFlat })
    act(() => result.current.reload())
    expect(result.current.source).toBeNull()
    await waitFor(() => expect(result.current.source).toMatchObject({ revision: 2 }))
  })

  it('signs again on a failed thumbnail without touching the draft', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    const before = result.current.source
    api.listFiles.mockResolvedValue({
      files: [file(PLAN, 'plan', { thumb_url: 'https://new.test/p' })],
    })
    act(() => result.current.onThumbError())
    await waitFor(() =>
      expect(result.current.source).toMatchObject({ planUrl: 'https://new.test/p' }),
    )
    expect(result.current.source).toMatchObject({ scene: (before as { scene: unknown }).scene })
    expect(api.getSceneDraft).toHaveBeenCalledOnce()
  })

  it('keeps what is on screen when signing again fails', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    api.listFiles.mockRejectedValue(new Error('offline'))
    act(() => result.current.refresh())
    await waitFor(() => expect(api.listFiles).toHaveBeenCalledTimes(2))
    expect(result.current.source).toMatchObject({ revision: 1 })
  })

  it('leaves out the files that are not valid and the ones without a thumbnail', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    api.listFiles.mockResolvedValue({
      files: [
        file(PLAN, 'plan', { thumb_url: null }),
        file(PHOTO, 'photo', { thumb_url: null }),
        file('p2', 'photo', { status: 'invalid' }),
      ],
    })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    expect(result.current.source).toMatchObject({ planUrl: null, photoThumbs: {} })
  })

  it('draws the plan from its full derivative, and from the thumbnail when that is missing', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    api.listFiles.mockResolvedValue({
      files: [file(PLAN, 'plan', { plan_url: 'https://signed.test/full?t=1' })],
    })
    const full = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(full.result.current.source).not.toBeNull())
    expect(full.result.current.source).toMatchObject({ planUrl: 'https://signed.test/full?t=1' })

    api.listFiles.mockResolvedValue({ files: [file(PLAN, 'plan')] })
    const fallback = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(fallback.result.current.source).not.toBeNull())
    expect(fallback.result.current.source).toMatchObject({
      planUrl: `https://signed.test/${PLAN}?t=1`,
    })
  })

  it('does not start from a plan that is not valid, or has no size', async () => {
    api.getSceneDraft.mockResolvedValue(null)
    api.getLatestJob.mockResolvedValue({
      files: [{ id: PLAN, kind: 'plan', status: 'invalid', width: 2400, height: 1200 }],
    })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).toBe('failed'))
  })

  it('does not bring a failed load back to life by signing again', async () => {
    api.getSceneDraft.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).toBe('failed'))
    act(() => result.current.refresh())
    await waitFor(() => expect(api.listFiles).toHaveBeenCalledTimes(2))
    expect(result.current.source).toBe('failed')
  })

  it('drops what arrives after it is gone, whether the read worked or not', async () => {
    let resolve!: (draft: unknown) => void
    let reject!: (error: unknown) => void
    api.getSceneDraft.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    api.getSceneDraft.mockReturnValueOnce(new Promise((_, r) => (reject = r)))
    const first = renderHook(() => usePreflightSource('p1'))
    const second = renderHook(() => usePreflightSource('p1'))
    first.unmount()
    second.unmount()
    resolve({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    reject(new Error('offline'))
    await Promise.resolve()
    expect(first.result.current.source).toBeNull()
    expect(second.result.current.source).toBeNull()
  })

  it('drops a signing that arrives after it is gone', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 1, schema_version: '0.1.0', scene: smallFlat })
    const { result, unmount } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    let resolve!: (list: unknown) => void
    api.listFiles.mockReturnValue(new Promise((r) => (resolve = r)))
    act(() => result.current.refresh())
    unmount()
    resolve({ files: [file(PLAN, 'plan', { thumb_url: 'https://late.test/p' })] })
    await Promise.resolve()
    expect(result.current.source).toMatchObject({ planUrl: `https://signed.test/${PLAN}?t=1` })
  })

  it('reads the latest approved version, when there is one', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 7, schema_version: '0.1.0', scene: smallFlat })
    api.getSceneVersion.mockResolvedValue({ version: 2, approved_at: '', scene: smallFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    expect(result.current.source).toMatchObject({ version: { number: 2, scene: smallFlat } })
    expect(api.getSceneVersion).toHaveBeenCalledWith('p1', 'latest', expect.any(AbortSignal))
  })

  it('uses the very scene of the draft for a version that is the same, so edits can be told', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 7, schema_version: '0.1.0', scene: smallFlat })
    api.getSceneVersion.mockResolvedValue({
      version: 2,
      approved_at: '',
      scene: structuredClone(smallFlat),
    })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    const source = result.current.source as { scene: unknown; version: { scene: unknown } }
    expect(source.version.scene).toBe(source.scene)
  })

  it('keeps its own scene for a version the draft was edited away from', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 7, schema_version: '0.1.0', scene: smallFlat })
    api.getSceneVersion.mockResolvedValue({ version: 2, approved_at: '', scene: cleanFlat })
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    const source = result.current.source as { scene: unknown; version: { scene: unknown } }
    expect(source.version.scene).toBe(cleanFlat)
    expect(source.version.scene).not.toBe(source.scene)
  })

  it('has no version for a project that was never approved', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 7, schema_version: '0.1.0', scene: smallFlat })
    api.getSceneVersion.mockRejectedValue(new ApiRequestError(404, 'not_found', 'Not found.'))
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    expect(result.current.source).toMatchObject({ version: null })
  })

  it('fails when the version cannot be read for another reason', async () => {
    api.getSceneDraft.mockResolvedValue({ revision: 7, schema_version: '0.1.0', scene: smallFlat })
    api.getSceneVersion.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).toBe('failed'))
  })

  it('does not look for a version when there is no draft yet', async () => {
    api.getSceneDraft.mockResolvedValue(null)
    const { result } = renderHook(() => usePreflightSource('p1'))
    await waitFor(() => expect(result.current.source).not.toBeNull())
    expect(api.getSceneVersion).not.toHaveBeenCalled()
    expect(result.current.source).toMatchObject({ version: null })
  })
})
