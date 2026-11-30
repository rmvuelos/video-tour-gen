import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ listFiles: vi.fn() }))
vi.mock('../lib/uploads', () => ({ listFiles: api.listFiles }))

import { ReadyView } from './ReadyView'

const row = (id: string, over: object = {}) => ({
  id,
  kind: 'photo',
  filename: `${id}.jpg`,
  size: 2048,
  mime: 'image/jpeg',
  status: 'valid',
  error_code: null,
  page_index: null,
  thumb_url: `https://s/${id}.jpg`,
  ...over,
})
const plan = (over: object = {}) =>
  row('plan', { kind: 'plan', filename: 'plan.pdf', mime: 'application/pdf', ...over })

const items = () =>
  within(screen.getByRole('list', { name: 'Your files' })).getAllByRole('listitem')
const srcs = (container: HTMLElement) =>
  [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'))

beforeEach(() => {
  api.listFiles.mockReset()
})

describe('ReadyView', () => {
  it('focuses its heading at once, before the files arrive', () => {
    api.listFiles.mockReturnValue(new Promise(() => undefined))
    render(<ReadyView projectId="p1" />)
    expect(screen.getByRole('heading', { name: 'Your files are ready' })).toHaveFocus()
  })

  it('lists the plan first, then the photos, each with name and status', async () => {
    api.listFiles.mockResolvedValue({ files: [row('b'), row('a'), plan()] })
    render(<ReadyView projectId="p1" />)
    await screen.findByRole('list', { name: 'Your files' })
    expect(items().map((li) => li.textContent)).toEqual([
      expect.stringContaining('plan.pdf'),
      expect.stringContaining('b.jpg'),
      expect.stringContaining('a.jpg'),
    ])
    expect(items()[0]).toHaveTextContent('Floor plan')
    expect(items()[1]).toHaveTextContent('Photo')
    expect(items()[1]).toHaveTextContent('Ready')
  })

  it('shows each signed thumbnail as decoration, lazy and at a fixed size', async () => {
    api.listFiles.mockResolvedValue({ files: [plan(), row('a')] })
    const { container } = render(<ReadyView projectId="p1" />)
    await screen.findByRole('list', { name: 'Your files' })
    expect(srcs(container)).toEqual(['https://s/plan.jpg', 'https://s/a.jpg'])
    const img = container.querySelector('img')!
    expect(img).toHaveAttribute('alt', '')
    expect(img).toHaveAttribute('loading', 'lazy')
    expect(img.parentElement).toHaveClass('size-thumb')
  })

  it('uses the file icon where there is no thumbnail', async () => {
    api.listFiles.mockResolvedValue({ files: [row('a', { thumb_url: null })] })
    const { container } = render(<ReadyView projectId="p1" />)
    await screen.findByRole('list', { name: 'Your files' })
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[data-icon]')).toBeInTheDocument()
  })

  it('falls back to the icon and lists again once when a thumbnail expired', async () => {
    api.listFiles.mockResolvedValueOnce({ files: [row('a', { thumb_url: 'https://s/old.jpg' })] })
    const { container } = render(<ReadyView projectId="p1" />)
    await screen.findByRole('list', { name: 'Your files' })
    api.listFiles.mockResolvedValueOnce({ files: [row('a', { thumb_url: 'https://s/new.jpg' })] })
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    await waitFor(() => expect(srcs(container)).toEqual(['https://s/new.jpg']))
    // The new URL fails as well: no second listing.
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(api.listFiles).toHaveBeenCalledTimes(2)
  })

  it('offers to try again when the files do not load, and keeps the heading', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('x'))
    render(<ReadyView projectId="p1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not load your files.')
    expect(screen.getByRole('heading', { name: 'Your files are ready' })).toBeInTheDocument()
    api.listFiles.mockResolvedValueOnce({ files: [row('a')] })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('a.jpg')).toBeInTheDocument()
  })
})
