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
const heading = () => screen.queryByRole('heading', { name: 'Your files are ready' })
const deferred = <T,>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  api.listFiles.mockReset()
})

describe('ReadyView loading', () => {
  it('says it is loading, with no ready heading, until the files arrive', async () => {
    const files = deferred<{ files: object[] }>()
    api.listFiles.mockReturnValue(files.promise)
    render(<ReadyView projectId="p1" />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading your files…')
    expect(heading()).not.toBeInTheDocument()
    files.resolve({ files: [plan(), row('a')] })
    const h = await screen.findByRole('heading', { name: 'Your files are ready' })
    await waitFor(() => expect(h).toHaveFocus())
    // One live region announces the result.
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('2 files')
    expect(screen.getByRole('status')).toHaveClass('sr-only')
  })

  it('cancels the request on unmount and when the project changes', () => {
    api.listFiles.mockReturnValue(new Promise(() => undefined))
    const { rerender, unmount } = render(<ReadyView projectId="p1" />)
    const first = api.listFiles.mock.calls[0]![1] as AbortSignal
    rerender(<ReadyView projectId="p2" />)
    expect(first.aborted).toBe(true)
    const second = api.listFiles.mock.calls[1]![1] as AbortSignal
    expect(second.aborted).toBe(false)
    unmount()
    expect(second.aborted).toBe(true)
  })
})

describe('ReadyView list', () => {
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

  it('says the true status of a file that is not valid', async () => {
    api.listFiles.mockResolvedValue({
      files: [row('a', { status: 'invalid' }), row('b', { status: 'uploaded' })],
    })
    render(<ReadyView projectId="p1" />)
    await screen.findByRole('list', { name: 'Your files' })
    expect(items()[0]).toHaveTextContent('Needs fixing')
    expect(items()[1]).toHaveTextContent('Not checked yet')
    expect(screen.getByRole('list')).not.toHaveTextContent('Ready')
  })

  it('separates the details with a comma for screen readers and a dot for the eyes', async () => {
    api.listFiles.mockResolvedValue({ files: [row('a')] })
    render(<ReadyView projectId="p1" />)
    await screen.findByRole('list', { name: 'Your files' })
    const li = items()[0]!
    expect(li.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2)
    expect([...li.querySelectorAll('.sr-only')].map((s) => s.textContent)).toEqual([', ', ', '])
  })

  it('wraps a long file name, keeping the full title', async () => {
    const filename = `${'a'.repeat(120)}.jpg`
    api.listFiles.mockResolvedValue({ files: [row('a', { filename })] })
    render(<ReadyView projectId="p1" />)
    const name = await screen.findByText(filename)
    expect(name).toHaveClass('[overflow-wrap:anywhere]')
    expect(name).toHaveAttribute('title', filename)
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

  it('keeps the list and the focus when re-signing fails', async () => {
    api.listFiles.mockResolvedValueOnce({ files: [row('a', { thumb_url: 'https://s/old.jpg' })] })
    const { container } = render(<ReadyView projectId="p1" />)
    const h = await screen.findByRole('heading', { name: 'Your files are ready' })
    await waitFor(() => expect(h).toHaveFocus())
    api.listFiles.mockRejectedValueOnce(new Error('x'))
    fireEvent.error(container.querySelector('img')!)
    await waitFor(() => expect(api.listFiles).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(items()).toHaveLength(1)
  })
})

describe('ReadyView load error', () => {
  it('shows the error instead of the ready heading, with no extra announcement', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('x'))
    render(<ReadyView projectId="p1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not load your files.')
    expect(heading()).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('keeps the Try again button, busy and focused, while reading again', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('x'))
    render(<ReadyView projectId="p1" />)
    const user = userEvent.setup()
    await screen.findByRole('alert')
    const again = deferred<{ files: object[] }>()
    api.listFiles.mockReturnValueOnce(again.promise)
    const button = screen.getByRole('button', { name: 'Try again' })
    await user.click(button)
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(button)
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await user.click(button)
    expect(api.listFiles).toHaveBeenCalledTimes(2)

    // It fails again: the alert stays and so does the focus.
    again.reject(new Error('y'))
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  it('moves the focus to the heading when Try again works', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('x'))
    render(<ReadyView projectId="p1" />)
    await screen.findByRole('alert')
    api.listFiles.mockResolvedValueOnce({ files: [row('a')] })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    const h = await screen.findByRole('heading', { name: 'Your files are ready' })
    await waitFor(() => expect(h).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent('1 file')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
