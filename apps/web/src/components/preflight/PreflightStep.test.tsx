import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { smallFlat } from '../../lib/preflight/test-scene'
import { ApiRequestError } from '../../lib/api'
import type { Project } from '../../lib/projects'

const api = vi.hoisted(() => ({
  getSceneDraft: vi.fn(),
  saveSceneDraft: vi.fn(),
  getSceneVersion: vi.fn(),
  listFiles: vi.fn(),
  getLatestJob: vi.fn(),
  skipAnalyze: vi.fn(),
}))
vi.mock('../../lib/scene', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/scene')>()),
  getSceneDraft: api.getSceneDraft,
  saveSceneDraft: api.saveSceneDraft,
  getSceneVersion: api.getSceneVersion,
}))
vi.mock('../../lib/uploads', () => ({
  listFiles: api.listFiles,
  getLatestJob: api.getLatestJob,
  skipAnalyze: api.skipAnalyze,
}))

import { SceneConflictError, SceneInvalidError } from '../../lib/scene'
import { PreflightStep } from './PreflightStep'

const PLAN = smallFlat.plan!.fileId
const project = (status: Project['status'] = 'preflight'): Project => ({
  id: 'p1',
  name: 'Loft',
  status,
  created_at: '',
})
const listing = {
  files: [{ id: PLAN, kind: 'plan', status: 'valid', thumb_url: 'https://signed.test/plan?t=1' }],
}

function setup(status: Project['status'] = 'preflight', phone = false, stuck = false) {
  // jsdom has no CSS or viewport: a wide screen, so the inspector sits beside the canvas
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  window.matchMedia = vi.fn(() => ({
    matches: !phone,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  const user = userEvent.setup()
  const ui = (next: Project['status'], late = stuck) => (
    <PreflightStep project={project(next)} onBack={() => {}} stuck={late} />
  )
  const view = render(ui(status))
  return {
    user,
    status: (next: Project['status']) => view.rerender(ui(next)),
    late: () => view.rerender(ui(status, true)),
  }
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.getSceneDraft.mockResolvedValue({ revision: 4, schema_version: '0.1.0', scene: smallFlat })
  api.listFiles.mockResolvedValue(listing)
  api.saveSceneDraft.mockResolvedValue({ revision: 5, warnings: [] })
  api.getSceneVersion.mockRejectedValue(new ApiRequestError(404, 'not_found', 'Not found.'))
})

const wall = () => screen.getByRole('button', { name: 'Wall' })
const canvas = () => screen.findByRole('application', { name: 'Floor plan' })
const changeHeight = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
  const field = await screen.findByLabelText(/^Wall height/)
  await user.clear(field)
  await user.type(field, `${value}{Enter}`)
}

describe('PreflightStep', () => {
  it('opens the draft over the signed plan and shows the draft state', async () => {
    setup()
    await canvas()
    expect(document.querySelector('image')).toHaveAttribute('href', 'https://signed.test/plan?t=1')
    expect(screen.getByText('Draft')).toBeInTheDocument()
    expect(screen.getByText('All changes saved')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start tracing' })).toBeNull()
  })

  it('saves an edit once, with the revision the draft came with', async () => {
    const { user } = setup()
    await changeHeight(user, '2.8')
    await waitFor(() => expect(api.saveSceneDraft).toHaveBeenCalledOnce(), { timeout: 3000 })
    expect(api.saveSceneDraft.mock.calls[0]![1]).toBe(4)
    expect(api.saveSceneDraft.mock.calls[0]![2].levels[0].heightM).toBe(2.8)
  })

  it('reports a load that failed, and tries again from the same button', async () => {
    api.getSceneDraft.mockRejectedValueOnce(new Error('offline'))
    const { user } = setup()
    expect(await screen.findByText('We could not load your floor plan.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await canvas()
    expect(screen.queryByText('We could not load your floor plan.')).toBeNull()
  })

  it('says the plan did not load and signs it again on request', async () => {
    const { user } = setup()
    await canvas()
    fireEvent.error(document.querySelector('image')!)
    expect(await screen.findByText('We could not load your plan.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    // once by itself when the image failed, once more on request
    await waitFor(() => expect(api.listFiles).toHaveBeenCalledTimes(3))
  })
})

describe('a project nobody analysed', () => {
  beforeEach(() => {
    api.getSceneDraft.mockResolvedValue(null)
    api.getLatestJob.mockResolvedValue({
      files: [{ id: PLAN, kind: 'plan', status: 'valid', width: 2400, height: 1200 }],
    })
  })

  it('asks to start tracing, with the tools out of reach until then', async () => {
    const { user } = setup('ready')
    expect(
      await screen.findByText('Start by setting the scale and tracing the outer walls'),
    ).toBeInTheDocument()
    expect((await canvas()).closest('[inert]')).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Start tracing' }))
    expect(screen.queryByRole('button', { name: 'Start tracing' })).toBeNull()
    expect((await canvas()).closest('[inert]')).toBeNull()
    await waitFor(() => expect(screen.getByRole('application')).toHaveFocus())
  })

  it('on a phone says tracing needs a larger screen, with nothing to start', async () => {
    setup('ready', true)
    expect(
      await screen.findByText('Review your plan here. Tracing needs a larger screen.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start tracing' })).toBeNull()
    // reviewing and approving stay possible, so the bar is there from the start
    expect(screen.getByRole('button', { name: /^Approve/ })).toBeInTheDocument()
    expect((await canvas()).closest('[inert]')).toBeNull() // the plan can still be looked at
  })

  it('makes the first save with revision 0', async () => {
    const { user } = setup('ready')
    await user.click(await screen.findByRole('button', { name: 'Start tracing' }))
    expect(api.saveSceneDraft).not.toHaveBeenCalled()
    await changeHeight(user, '2.8')
    await waitFor(() => expect(api.saveSceneDraft).toHaveBeenCalledOnce(), { timeout: 3000 })
    expect(api.saveSceneDraft.mock.calls[0]![1]).toBe(0)
  })
})

describe('an analysis running', () => {
  it('shows an indeterminate progress bar and the tools disabled', async () => {
    setup('analyzing')
    expect(await screen.findByText('We are reading your plan')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
    await waitFor(() => expect(wall()).toHaveAttribute('aria-disabled', 'true'))
  })
})

describe('the step around the editor', () => {
  it('is a labelled region of the page', async () => {
    setup()
    expect(await screen.findByRole('region', { name: 'Floor plan editor' })).toBeInTheDocument()
  })

  it('says it is reading the plan while an analysis runs, and that it is ready after', async () => {
    const { status } = setup('analyzing')
    expect(await screen.findByText('Reading your plan')).toBeInTheDocument()
    expect(screen.queryByText('Your plan is ready')).toBeNull()
    status('preflight')
    expect(await screen.findByText('Your plan is ready')).toBeInTheDocument()
    await waitFor(() => expect(api.getSceneDraft).toHaveBeenCalledTimes(2)) // the analysis wrote it
  })

  it('says so when the draft has no plan, instead of drawing on nothing', async () => {
    api.getSceneDraft.mockResolvedValue({
      revision: 4,
      schema_version: '0.1.0',
      scene: { ...smallFlat, plan: undefined },
    })
    setup()
    expect(await screen.findByText(/no floor plan to show/)).toBeInTheDocument()
    expect(screen.queryByRole('application', { name: 'Floor plan' })).toBeNull()
  })
})

describe('what the server answers to a save', () => {
  it('stops at a revision conflict, says so and reloads the plan on request', async () => {
    api.saveSceneDraft.mockRejectedValue(new SceneConflictError('revision_conflict'))
    api.getSceneDraft.mockResolvedValueOnce({
      revision: 4,
      schema_version: '0.1.0',
      scene: smallFlat,
    })
    const { user } = setup()
    await changeHeight(user, '2.8')
    const alert = await screen.findByText(
      'This plan changed in another tab. Reload discards the changes you made here.',
      {},
      { timeout: 3000 },
    )
    expect(alert).toBeInTheDocument()
    // the focus goes where the way out is, and the alert is the only one that speaks; the move is
    // an effect, so it can land a tick after the text does
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reload' })).toHaveFocus())
    const spoken = screen.getAllByRole('alert').filter((a) => a.textContent !== '')
    expect(spoken).toHaveLength(1)
    expect(screen.getByText('Changes not saved: reload the plan')).toBeInTheDocument()
    await waitFor(() => expect(wall()).toHaveAttribute('aria-disabled', 'true'))
    api.getSceneDraft.mockResolvedValue({ revision: 6, schema_version: '0.1.0', scene: smallFlat })
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(wall()).not.toHaveAttribute('aria-disabled'))
    expect(screen.queryByText(/This plan changed in another tab/)).toBeNull()
  })

  it('goes read-only when the project can no longer be edited', async () => {
    api.saveSceneDraft.mockRejectedValue(new SceneConflictError('project_not_editable'))
    const { user } = setup()
    await changeHeight(user, '2.8')
    expect(
      await screen.findByText(/can't be edited now/, {}, { timeout: 3000 }),
    ).toBeInTheDocument()
    await waitFor(() => expect(wall()).toHaveAttribute('aria-disabled', 'true'))
  })

  it('lists what is invalid, rings it on the plan and selects it on request', async () => {
    const wall = smallFlat.levels[0]!.walls.findIndex((w) => w.openings.length > 0)
    const path = `/levels/0/walls/${wall}/openings/0/offsetM`
    api.saveSceneDraft.mockRejectedValue(
      new SceneInvalidError('scene_invalid', [{ code: 'opening_out_of_wall', message: '', path }]),
    )
    const { user } = setup()
    await changeHeight(user, '2.8')
    const row = await screen.findByText(/does not fit in this wall/, {}, { timeout: 3000 })
    expect(row).toHaveTextContent(`Door on wall ${wall + 1}`)
    expect(document.querySelectorAll('[data-halo="problem"]')).toHaveLength(1)
    expect(screen.getByText('Changes not saved: fix the marked items')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Show Door on wall/ }))
    expect(screen.getByRole('heading', { name: /Door/ })).toBeInTheDocument()
  })

  it('offers to continue without suggestions only while a stuck analysis blocks the editor', async () => {
    api.skipAnalyze.mockResolvedValue(undefined)
    const { user, status } = setup('analyzing', false, true)
    await user.click(await screen.findByRole('button', { name: 'Continue without suggestions' }))
    expect(api.skipAnalyze).toHaveBeenCalledWith('p1')
    status('ready')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Continue without suggestions' })).toBeNull(),
    )
  })

  it('announces a stuck analysis in its own region, and keeps the focus on the step when it ends', async () => {
    api.skipAnalyze.mockResolvedValue(undefined)
    const { user, status, late } = setup('analyzing')
    await canvas()
    late()
    const region = () => document.querySelector('.sr-only[role="status"]')
    await waitFor(() => expect(region()).toHaveTextContent('Suggestions are taking too long.'))
    const button = await screen.findByRole('button', { name: 'Continue without suggestions' })
    await user.click(button)
    expect(button).toHaveFocus()
    status('ready') // the alert goes away with the button that had the focus
    await waitFor(() => expect(document.activeElement?.getAttribute('tabindex')).toBe('-1'))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('does not offer it when the analysis is not stuck, nor once the project is ready', async () => {
    const first = setup('analyzing')
    await canvas()
    expect(screen.queryByText('Suggestions are taking too long.')).toBeNull()
    first.status('ready')
    expect(screen.queryByText('Suggestions are taking too long.')).toBeNull()
  })
})
