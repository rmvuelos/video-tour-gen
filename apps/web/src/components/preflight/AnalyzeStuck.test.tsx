import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../lib/api'

const api = vi.hoisted(() => ({ skipAnalyze: vi.fn() }))
vi.mock('../../lib/uploads', () => api)

import { AnalyzeStuck } from './AnalyzeStuck'

const setup = () => {
  const say = vi.fn()
  const onDone = vi.fn()
  render(
    <>
      <h1 tabIndex={-1}>Check your floor plan.</h1>
      <AnalyzeStuck projectId="p1" say={say} onDone={onDone} />
    </>,
  )
  return { say, onDone, user: userEvent.setup() }
}
const button = () => screen.getByRole('button', { name: 'Continue without suggestions' })

// A returned mock would run as cleanup, so a block here.
beforeEach(() => {
  api.skipAnalyze.mockReset()
})

describe('AnalyzeStuck', () => {
  it('shows the alert quietly: the step announces it', () => {
    setup()
    expect(screen.getByText('Suggestions are taking too long.')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('skips, reads the project again, says nothing itself and stays busy for the reload', async () => {
    api.skipAnalyze.mockResolvedValue(undefined)
    const { say, onDone, user } = setup()
    await user.click(button())
    expect(api.skipAnalyze).toHaveBeenCalledWith('p1')
    expect(onDone).toHaveBeenCalledOnce()
    expect(say).not.toHaveBeenCalled()
    expect(button()).toHaveAttribute('aria-disabled', 'true')
  })

  it('on a 409 says it is still reading, reads again and leaves the button ready', async () => {
    api.skipAnalyze.mockRejectedValue(new ApiRequestError(409, 'job_not_stuck', 'Not stuck.'))
    const { say, onDone, user } = setup()
    await user.click(button())
    expect(say).toHaveBeenCalledWith('Still reading your plan.')
    expect(onDone).toHaveBeenCalledOnce()
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'))
    expect(button()).toHaveFocus()
  })

  it('announces any other error and keeps the button, with the focus, to try again', async () => {
    api.skipAnalyze.mockRejectedValue(new ApiRequestError(500, 'internal_error', 'Server error.'))
    const { say, onDone, user } = setup()
    await user.click(button())
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith('We could not skip the suggestions. Try again.'),
    )
    expect(onDone).not.toHaveBeenCalled()
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'))
    expect(button()).toHaveFocus()
  })

  it('ignores a second click while the first is in flight', async () => {
    api.skipAnalyze.mockReturnValue(new Promise(() => undefined))
    const { user } = setup()
    await user.click(button())
    await user.click(button())
    expect(api.skipAnalyze).toHaveBeenCalledOnce()
    expect(button()).toHaveAttribute('aria-disabled', 'true')
  })
})
