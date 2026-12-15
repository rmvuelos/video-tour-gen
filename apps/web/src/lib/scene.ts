import { z } from 'zod'
import { ApiRequestError, apiFetch } from './api'
import { Scene } from './scene/schema'

const revision = z.int().min(0)
const schemaVersion = z.string()
const warnings = z.array(z.object({ path: z.string(), code: z.string() }))
const draftEnvelope = z.object({ revision, schema_version: schemaVersion, scene: Scene })
// PUT and approve do not echo the scene back; warnings never block.
const savedEnvelope = z.object({ revision, warnings })
const approvedEnvelope = z.object({ version: z.int().min(1), approved_at: z.string(), warnings })
const versionEnvelope = z.object({
  version: z.int().min(1),
  schema_version: schemaVersion,
  approved_at: z.string(),
  scene: Scene,
})

/** One thing the server rejected: `path` points into the scene, `null` when it is not about one field. */
export type SceneIssue = { code: string; message: string; path: string | null }

const CONFLICT_CODES = [
  'revision_conflict',
  'project_not_editable',
  'already_approved',
  'version_limit',
] as const
type ConflictCode = (typeof CONFLICT_CODES)[number]

/** 409. `code` tells a stale revision (reload) from a project that cannot take the change. */
export class SceneConflictError extends Error {
  constructor(readonly code: ConflictCode) {
    super(
      code === 'revision_conflict'
        ? 'The scene changed somewhere else.'
        : 'The project does not accept this change now.',
    )
    this.name = 'SceneConflictError'
  }
}

/** 422 on save: bad JSON, bad envelope or a scene that does not validate. */
export class SceneInvalidError extends Error {
  constructor(
    readonly code: string,
    readonly issues: SceneIssue[],
    cause?: unknown,
  ) {
    super('The scene is not valid.', { cause })
    this.name = 'SceneInvalidError'
  }
}

/** 422 on approve: data still pending review or missing. */
export class SceneNotApprovableError extends Error {
  constructor(
    readonly code: string,
    readonly issues: SceneIssue[],
    cause?: unknown,
  ) {
    super('The scene cannot be approved yet.', { cause })
    this.name = 'SceneNotApprovableError'
  }
}

/** A 2xx answer that is not the shape we expect: external data is never trusted. */
export class SceneResponseError extends Error {
  constructor(cause?: unknown) {
    super('Unexpected answer from the server.', { cause })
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
  if (!result.success) throw new SceneResponseError(result.error)
  return result.data
}

const CONFLICTS = new Set<string>(CONFLICT_CODES)

/** Turns the API's typed answers into errors; any other failure passes through unchanged. */
function mapError(
  error: unknown,
  blocked: ReadonlySet<string>,
  make: (code: string, issues: SceneIssue[], cause: unknown) => Error,
) {
  if (!(error instanceof ApiRequestError)) return error
  if (error.status === 409 && CONFLICTS.has(error.code)) {
    return new SceneConflictError(error.code as ConflictCode)
  }
  if (error.status === 422 && blocked.has(error.code)) {
    return make(error.code, issuesOf(error), error)
  }
  return error
}

const SAVE_422 = new Set(['scene_invalid', 'validation_error', 'invalid_json'])
const APPROVE_422 = new Set(['approval_blocked'])

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/scene`

/** `null` when the project has no draft yet (404 scene_not_found); any other failure throws. */
export async function getSceneDraft(projectId: string, signal: AbortSignal | null = null) {
  try {
    return parse(draftEnvelope, await apiFetch(base(projectId), { signal }))
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === 'scene_not_found') return null
    throw error
  }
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
    throw mapError(error, SAVE_422, (c, i, e) => new SceneInvalidError(c, i, e))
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
    return parse(approvedEnvelope, await apiFetch(url, { method: 'POST', body, signal }))
  } catch (error) {
    throw mapError(error, APPROVE_422, (c, i, e) => new SceneNotApprovableError(c, i, e))
  }
}

export async function getSceneVersion(
  projectId: string,
  version: number | 'latest',
  signal: AbortSignal | null = null,
) {
  if (version !== 'latest' && !(Number.isSafeInteger(version) && version > 0)) {
    throw new RangeError('The version must be a positive integer or "latest".')
  }
  const url = `${base(projectId)}/versions/${version}`
  return parse(versionEnvelope, await apiFetch(url, { signal }))
}
