import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../lib/api'
import { cleanFlat, smallFlat } from '../../lib/preflight/test-scene'
import type { Project } from '../../lib/projects'
import type { Scene } from '../../lib/scene/schema'

const api = vi.hoisted(() => ({
  getSceneDraft: vi.fn(),
  saveSceneDraft: vi.fn(),
  approveScene: vi.fn(),
  getSceneVersion: vi.fn(),
  listFiles: vi.fn(),
  getLatestJob: vi.fn(),
}))
vi.mock('../../lib/scene', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/scene')>()),
  ...api,
}))
vi.mock('../../lib/uploads', () => ({ listFiles: api.listFiles, getLatestJob: api.getLatestJob }))
// jsdom has no WebGL: the 3D view is a placeholder that says what scene it got.
vi.mock('../scene/SceneView', () => ({
  SceneView: ({ scene }: { scene: Scene }) => (
    <div data-testid="scene-3d">{`${scene.levels[0]!.walls.length} walls`}</div>
  ),
}))

import { SceneConflictError, SceneNotApprovableError } from '../../lib/scene'
import { PreflightStep } from './PreflightStep'

const project = (status: Project['status'] = 'preflight'): Project => ({
  id: 'p1',
  name: 'Loft',
  status,
  created_at: '',
})
const draft = (scene: Scene, revision = 4) => ({ revision, schema_version: '0.1.0', scene })
const onBack = vi.fn()
const onStale = vi.fn()
const onTour = vi.fn()

function setup(status: Project['status'] = 'preflight') {
  document.documentElement.style.setProperty('--breakpoint-editor', '80rem')
  document.documentElement.style.setProperty('--breakpoint-sheet', '48rem')
  window.matchMedia = vi.fn(() => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  const user = userEvent.setup()
  const ui = (next: Project['status']) => (
    <PreflightStep project={project(next)} onBack={onBack} onStale={onStale} onTour={onTour} />
  )
  const view = render(ui(status))
  return { user, status: (next: Project['status']) => view.rerender(ui(next)) }
}

const approve = () => screen.findByRole('button', { name: /^Approve & generate/ })
const pill = (text: string) => screen.findByText(text)
const heightField = () => screen.findByLabelText(/^Wall height/)

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  onBack.mockReset()
  onStale.mockReset()
  onTour.mockReset()
  api.getSceneDraft.mockResolvedValue(draft(cleanFlat))
  api.listFiles.mockResolvedValue({ files: [] })
  api.saveSceneDraft.mockImplementation((_id, revision) =>
    Promise.resolve({ revision: revision + 1, warnings: [] }),
  )
  api.approveScene.mockResolvedValue({ version: 1, approved_at: '', warnings: [] })
  api.getSceneVersion.mockRejectedValue(new ApiRequestError(404, 'not_found', 'Not found.'))
})

describe('the bottom bar while editing', () => {
  it('says what is missing and keeps Approve described by it, not working', async () => {
    api.getSceneDraft.mockResolvedValue(draft(smallFlat))
    const { user } = setup()
    const button = await approve()
    const help = screen.getByText(/^Before you can approve: 4 items to review/)
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(help.textContent!)
    await user.click(button)
    expect(api.approveScene).not.toHaveBeenCalled()
  })

  it('says it is ready when nothing is missing', async () => {
    setup()
    expect(await screen.findByText('Ready to approve.')).toBeInTheDocument()
    expect(await approve()).not.toHaveAttribute('aria-disabled')
  })

  it('goes back to the uploads once what is pending is saved', async () => {
    const { user } = setup()
    await user.click(await screen.findByRole('button', { name: 'Back to uploads' }))
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
  })

  it('stays when what is pending cannot be saved', async () => {
    api.saveSceneDraft.mockRejectedValue(new Error('offline'))
    const { user } = setup()
    const field = await heightField()
    await user.clear(field)
    await user.type(field, '2.8{Enter}')
    await user.click(screen.getByRole('button', { name: 'Back to uploads' }))
    expect(
      await screen.findByText(/could not be saved, so you are still here/i),
    ).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
  })
})

describe('pressing Approve while something is missing', () => {
  it('says out loud what is missing, and does not approve', async () => {
    api.getSceneDraft.mockResolvedValue(draft(smallFlat))
    const { user } = setup()
    await user.click(await approve())
    expect(
      await screen.findByText(/^Before you can approve: 4 items to review/, { selector: 'span' }),
    ).toBeInTheDocument()
    expect(api.approveScene).not.toHaveBeenCalled()
  })
})

describe('approving', () => {
  it('saves what is pending, approves that revision and shows the approved state', async () => {
    const { user } = setup()
    const field = await heightField()
    await user.clear(field)
    await user.type(field, '2.8{Enter}')
    await user.click(await approve())
    await waitFor(() => expect(api.approveScene).toHaveBeenCalledOnce())
    expect(api.saveSceneDraft).toHaveBeenCalledOnce() // sent at once, not after the 800 ms
    expect(api.approveScene.mock.calls[0]![1]).toBe(5)
    expect(await pill('Approved · v1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Open 3D tour/ })).toBeInTheDocument()
    // the button that took the focus is gone: it goes to the next thing to do
    expect(screen.getByRole('button', { name: /Open 3D tour/ })).toHaveFocus()
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Wall' })).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(screen.getByText('Approved as version 1.')).toBeInTheDocument()
  })

  it('shows the list the server sends when it blocks the approval, and clears it on an edit', async () => {
    api.approveScene.mockRejectedValue(
      new SceneNotApprovableError('approval_blocked', [
        { code: 'no_rooms', message: '', path: '/levels/0/rooms' },
        { code: 'photo_unassigned', message: '', path: '/photos/0/roomId' },
      ]),
    )
    const { user } = setup()
    await user.click(await approve())
    expect(
      await screen.findByText(
        'Before you can approve: 1 photo without a room, Add at least one room.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(/The plan was not approved/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Approve/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    const field = await heightField()
    await user.clear(field)
    await user.type(field, '2.8{Enter}')
    expect(await screen.findByText('Ready to approve.')).toBeInTheDocument()
  })

  it('does not approve a draft it could not save', async () => {
    api.saveSceneDraft.mockRejectedValue(new Error('offline'))
    const { user } = setup()
    const field = await heightField()
    await user.clear(field)
    await user.type(field, '2.8{Enter}')
    await user.click(await approve())
    expect(await screen.findByText(/could not be saved/i)).toBeInTheDocument()
    expect(api.approveScene).not.toHaveBeenCalled()
    expect(screen.queryByText(/^Approved/)).toBeNull()
  })

  it('says the plan changed elsewhere when the revision is stale, and reloads on request', async () => {
    api.approveScene.mockRejectedValue(new SceneConflictError('revision_conflict'))
    const { user } = setup()
    await user.click(await approve())
    expect(await screen.findByText(/This plan changed in another tab/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(api.getSceneDraft).toHaveBeenCalledTimes(2))
  })

  it('asks the page to read the project again when the server says it was approved already', async () => {
    api.approveScene.mockRejectedValue(new SceneConflictError('already_approved'))
    const { user } = setup()
    await user.click(await approve())
    await waitFor(() => expect(onStale).toHaveBeenCalledOnce())
  })

  it('shows the project as approved when the project is read again and it is', async () => {
    api.approveScene.mockRejectedValue(new SceneConflictError('already_approved'))
    const { user, status } = setup()
    await user.click(await approve())
    await waitFor(() => expect(onStale).toHaveBeenCalledOnce())
    api.getSceneVersion.mockResolvedValue({ version: 3, approved_at: '', scene: cleanFlat })
    status('approved') // what the page does when it has read the project again
    expect(await pill('Approved · v3')).toBeInTheDocument()
    expect(
      await screen.findByText('This plan is approved.', { selector: 'span' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Open 3D tour/ })).toBeInTheDocument()
  })

  it('tells a network failure and lets the person try again', async () => {
    api.approveScene.mockRejectedValueOnce(new Error('offline'))
    const { user } = setup()
    await user.click(await approve())
    expect(
      await screen.findByText('We could not approve your plan. Try again.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Approve/ }))
    expect(await pill('Approved · v1')).toBeInTheDocument()
    expect(screen.queryByText('We could not approve your plan. Try again.')).toBeNull()
  })
})

describe('an approved plan', () => {
  beforeEach(() => {
    api.getSceneVersion.mockResolvedValue({ version: 3, approved_at: '', scene: cleanFlat })
  })

  it('opens read-only, with the version in the pill and the tour one press away', async () => {
    setup('approved')
    expect(await pill('Approved · v3')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Wall' })).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(screen.getByRole('button', { name: 'Edit plan' })).toBeInTheDocument()
  })

  it('unlocks on Edit plan, moves the focus to the plan and says edits need approving again', async () => {
    const { user } = setup('approved')
    await user.click(await screen.findByRole('button', { name: 'Edit plan' }))
    expect(screen.getByRole('application', { name: 'Floor plan' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Wall' })).not.toHaveAttribute('aria-disabled')
    expect(screen.getByText(/need approving again/i)).toBeInTheDocument()
    expect(screen.getByText('No changes since v3.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Approve/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('says it was edited since the approved version, and can approve again', async () => {
    const { user } = setup('approved')
    await user.click(await screen.findByRole('button', { name: 'Edit plan' }))
    const field = await heightField()
    await user.clear(field)
    await user.type(field, '2.8{Enter}')
    expect(await pill('Edited since v3')).toBeInTheDocument()
    api.approveScene.mockResolvedValue({ version: 4, approved_at: '', warnings: [] })
    await user.click(await approve())
    expect(await pill('Approved · v4')).toBeInTheDocument()
  })

  it('opens the approved version in 3D on the same page and comes back to the button', async () => {
    const { user } = setup('approved')
    await user.click(await screen.findByRole('button', { name: /Open 3D tour/ }))
    expect(await screen.findByTestId('scene-3d')).toHaveTextContent('6 walls')
    expect(api.getSceneVersion).toHaveBeenLastCalledWith('p1', 3, expect.any(AbortSignal))
    expect(screen.getByRole('heading', { name: 'Your 3D tour' })).toHaveFocus()
    expect(onTour).toHaveBeenLastCalledWith(true)
    expect(screen.queryByRole('application', { name: 'Floor plan' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Back to plan' }))
    expect(onTour).toHaveBeenLastCalledWith(false)
    expect(await screen.findByRole('application', { name: 'Floor plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Open 3D tour/ })).toHaveFocus()
  })

  it('says the tour did not load, and tries again', async () => {
    api.getSceneVersion.mockResolvedValueOnce({ version: 3, approved_at: '', scene: cleanFlat })
    api.getSceneVersion.mockRejectedValueOnce(new Error('offline'))
    const { user } = setup('approved')
    await user.click(await screen.findByRole('button', { name: /Open 3D tour/ }))
    expect(await screen.findByText('We could not load your 3D tour.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('scene-3d')).toBeInTheDocument()
    expect(within(document.body).queryByText('We could not load your 3D tour.')).toBeNull()
  })
})
