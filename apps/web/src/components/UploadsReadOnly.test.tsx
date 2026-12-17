import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadsReadOnly } from './UploadsReadOnly'

const api = vi.hoisted(() => ({ listFiles: vi.fn() }))
vi.mock('../lib/uploads', () => ({ listFiles: api.listFiles }))

const file = (id: string, kind: string, name: string, thumb: string | null) => ({
  id,
  kind,
  filename: name,
  size: 2048,
  mime: 'image/jpeg',
  status: 'valid',
  error_code: null,
  page_index: null,
  thumb_url: thumb,
})

beforeEach(() => {
  api.listFiles.mockReset()
  api.listFiles.mockResolvedValue({
    files: [
      file('f1', 'plan', 'plan.pdf', 'https://x/p.jpg'),
      file('f2', 'photo', 'kitchen.jpg', null),
    ],
  })
})

describe('UploadsReadOnly', () => {
  it('lists the files the analysis used, with no way to change them', async () => {
    render(<UploadsReadOnly projectId="p1" onBack={() => {}} />)
    expect(await screen.findByText('plan.pdf')).toBeInTheDocument()
    expect(screen.getByText('kitchen.jpg')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /remove|replace|upload/i })).toBeNull()
  })

  it('explains why they cannot change and what re-analysing costs', async () => {
    render(<UploadsReadOnly projectId="p1" onBack={() => {}} />)
    expect(await screen.findByText(/after the analysis/i)).toHaveTextContent(
      /to use other files you have to analyse again, which discards the draft/i,
    )
  })

  it('goes back to the plan, and moves the focus to the heading when it opens', async () => {
    const onBack = vi.fn()
    render(<UploadsReadOnly projectId="p1" onBack={onBack} />)
    expect(await screen.findByRole('heading', { name: 'Your uploads' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Back to plan' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('says the files did not load and tries again', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('offline'))
    render(<UploadsReadOnly projectId="p1" onBack={() => {}} />)
    expect(await screen.findByText('We could not load your files.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('plan.pdf')).toBeInTheDocument()
  })
})
