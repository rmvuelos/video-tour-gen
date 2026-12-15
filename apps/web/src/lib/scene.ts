import { z } from 'zod'
import { ApiRequestError, apiFetch } from './api'
import { Scene } from './scene/schema'

const revision = z.int().min(0)
const schemaVersion = z.string()
const draftEnvelope = z.object({ revision, schema_version: schemaVersion, scene: Scene })
// PUT answers with the new revision; the scene we sent is not echoed back.
const savedEnvelope = z.object({ revision, schema_version: schemaVersion })
const versionEnvelope = z.object({
  version: z.int().min(1),
  schema_version: schemaVersion,
  approved_at: z.string(),
  scene: Scene,
})

/** One thing the server rejected: `path` points into the scene, `null` when it is not about one field. */
export type SceneIssue = { code: string; message: string; path: string | null }

/** 409: the draft changed since `revision` was read. */
export class SceneConflictError extends Error {
  constructor() {
    super('The scene changed somewhere else.')
    this.name = 'SceneConflictError'
  }
}

/** 422 on save: the scene does not validate. */
export class SceneInvalidError extends Error {
  constructor(readonly issues: SceneIssue[]) {
    super('The scene is not valid.')
    this.name = 'SceneInvalidError'
  }
}

/** 422 on approve: data still pending review or missing. */
export class SceneNotApprovableError extends Error {
  constructor(readonly issues: SceneIssue[]) {
    super('The scene cannot be approved yet.')
    this.name = 'SceneNotApprovableError'
  }
}

/** A 2xx answer that is not the shape we expect: external data is never trusted. */
export class SceneResponseError extends Error {
  constructor() {
    super('Unexpected answer from the server.')
    this.name = 'SceneResponseError'
  }
}

const issuesOf = (error: ApiRequestError): SceneIssue[] =>
  (error.details ?? []).map(({ code, message, path }) => ({
    code,
    message,
    path: typeof path === 'string' ? path : null,
  }))

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data)
  if (!result.success) throw new SceneResponseError()
  return result.data
}

/** Turns the API's status codes into the typed errors; anything else passes through unchanged. */
function mapError(error: unknown, on422: (issues: SceneIssue[]) => Error) {
  if (error instanceof ApiRequestError) {
    if (error.status === 409) return new SceneConflictError()
    if (error.status === 422) return on422(issuesOf(error))
  }
  return error
}

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/scene`

export async function getSceneDraft(projectId: string, signal: AbortSignal | null = null) {
  return parse(draftEnvelope, await apiFetch(base(projectId), { signal }))
}

export async function saveSceneDraft(
  projectId: string,
  expectedRevision: number,
  scene: Scene,
  signal: AbortSignal | null = null,
) {
  try {
    const body = { revision: expectedRevision, scene }
    return parse(savedEnvelope, await apiFetch(base(projectId), { method: 'PUT', body, signal }))
  } catch (error) {
    throw mapError(error, (issues) => new SceneInvalidError(issues))
  }
}

export async function approveScene(
  projectId: string,
  expectedRevision: number,
  signal: AbortSignal | null = null,
) {
  try {
    const body = { revision: expectedRevision }
    const url = `${base(projectId)}/approve`
    return parse(versionEnvelope, await apiFetch(url, { method: 'POST', body, signal }))
  } catch (error) {
    throw mapError(error, (issues) => new SceneNotApprovableError(issues))
  }
}

export async function getSceneVersion(
  projectId: string,
  version: number | 'latest',
  signal: AbortSignal | null = null,
) {
  const url = `${base(projectId)}/versions/${version}`
  return parse(versionEnvelope, await apiFetch(url, { signal }))
}
