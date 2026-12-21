import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  apiFetch: mock.apiFetch,
}))

// The editor has its own tests: here it only shows which project and status it was given.
vi.mock('../components/preflight/PreflightStep', () => ({
  PreflightStep: ({
    project,
    onBack,
    onStale,
    onTour,
    stuck,
  }: {
    project: { status: string }
    onBack: () => void
    onStale: () => void
    onTour: (open: boolean) => void
    stuck?: boolean
  }) => (
    <>
      <p>{`editor for a ${project.status} project`}</p>
      {stuck && <p>mock stuck</p>}
      <button onClick={onBack}>mock back</button>
      <button onClick={onStale}>mock stale</button>
      <button onClick={() => onTour(true)}>mock open tour</button>
      <button onClick={() => onTour(false)}>mock close tour</button>
    </>
  ),
}))

import { ApiRequestError } from '../lib/api'
import { ProjectPage } from './ProjectPage'

const project = (status = 'draft') => ({ id: 'p1', name: 'Loft', status, created_at: '' })

/** Answers the project and its file list by path; anything else never settles. */
function answer(status = 'draft') {
  mock.apiFetch.mockImplementation((path: string) =>
    path.endsWith('/files')
      ? Promise.resolve({ files: [] })
      : path === '/projects/p1'
        ? Promise.resolve(project(status))
        : new Promise(() => undefined),
  )
}

// A returned function would run as cleanup, so no arrow expression here.
beforeEach(() => {
  mock.apiFetch.mockReset()
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/projects/p1']}>
      <Routes>
        <Route
          path="/projects/:id"
          element={
            <>
              <Link to="/projects/p2">other</Link>
              <ProjectPage />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ProjectPage', () => {
  it('shows the project name as a focused, wrapping heading', async () => {
    answer()
    renderPage()
    const heading = await screen.findByRole('heading', { name: 'Loft' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(heading).toHaveClass('break-words')
  })

  it('keeps Try again in place, busy and focused, while the project is read again', async () => {
    mock.apiFetch.mockRejectedValueOnce(new ApiRequestError(500, 'internal_error', 'Server error.'))
    renderPage()
    const user = userEvent.setup()
    await screen.findByRole('alert')
    let fail!: (e: unknown) => void
    mock.apiFetch.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const button = screen.getByRole('button', { name: 'Try again' })
    await user.click(button)
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(button)
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByText('Loading project…')).not.toBeInTheDocument()

    // Fails again: the alert and the focus stay.
    await act(async () => fail(new ApiRequestError(500, 'internal_error', 'Server error.')))
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'))
    expect(button).toHaveFocus()

    // Works: the page title takes the focus.
    answer()
    await user.click(button)
    const title = await screen.findByRole('heading', { name: 'Loft' })
    await waitFor(() => expect(title).toHaveFocus())
  })

  it.each(['draft', 'needs_fix'])('shows the uploader for a %s project', async (status) => {
    answer(status)
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeInTheDocument()
  })

  it('opens step 02 for a ready project, with its title focused and no uploader', async () => {
    answer('ready')
    renderPage()
    const heading = await screen.findByRole('heading', { name: 'Check your floor plan.' })
    // The heading renders before the effect that focuses it runs.
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByText('editor for a ready project')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Progress' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Photos' })).not.toBeInTheDocument()
  })

  it('moves the header to phase 03 while the tour is open, and back when it closes', async () => {
    answer('approved')
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { name: 'Check your floor plan.' })
    await user.click(screen.getByRole('button', { name: 'mock open tour' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Walk through your tour.' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Check your floor plan.' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'mock close tour' }))
    expect(screen.getByRole('heading', { name: 'Check your floor plan.' })).toBeVisible()
  })

  it('follows the ingest of an ingesting project and shows the result when it is done', async () => {
    let status = 'ingesting'
    mock.apiFetch.mockImplementation((path: string) => {
      if (path.endsWith('/jobs/latest')) {
        status = 'ready'
        return Promise.resolve({ id: 'j', status: 'done', error_code: null, files: [] })
      }
      if (path.endsWith('/files')) return Promise.resolve({ files: [] })
      return Promise.resolve(project(status))
    })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'Check your floor plan.' }),
    ).toBeInTheDocument()
    expect(mock.apiFetch.mock.calls.filter(([path]) => path === '/projects/p1')).toHaveLength(2)
  })

  it('returns to the uploader with the invalid files marked when the ingest needs fixes', async () => {
    let status = 'ingesting'
    mock.apiFetch.mockImplementation((path: string) => {
      if (path.endsWith('/jobs/latest')) {
        status = 'needs_fix'
        return Promise.resolve({ id: 'j', status: 'done', error_code: null, files: [] })
      }
      if (path.endsWith('/files')) {
        return Promise.resolve({
          files: [
            {
              id: 'f1',
              kind: 'photo',
              filename: 'a.jpg',
              size: 1,
              mime: 'image/jpeg',
              status: 'invalid',
              error_code: 'corrupt_file',
              page_index: null,
            },
            {
              id: 'f2',
              kind: 'photo',
              filename: 'b.jpg',
              size: 1,
              mime: 'image/jpeg',
              status: 'invalid',
              error_code: 'too_large_pixels',
              page_index: null,
            },
          ],
        })
      }
      return Promise.resolve(project(status))
    })
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeInTheDocument()
    expect(screen.getByText('2 files need fixing')).toBeInTheDocument()
    expect(
      screen.getByText('The file is damaged or unreadable. Choose another one.'),
    ).toBeInTheDocument()
    expect(screen.getByText(/too many pixels/)).toBeInTheDocument()
  })

  it('prefills the details of the project in the uploader', async () => {
    mock.apiFetch.mockImplementation((path: string) =>
      path.endsWith('/files')
        ? Promise.resolve({ files: [] })
        : Promise.resolve({
            ...project('needs_fix'),
            area_m2: 64.5,
            area_kind: 'built',
            description: 'North light',
          }),
    )
    renderPage()
    expect(await screen.findByLabelText('Area (m²)')).toHaveValue('64.5')
    expect(screen.getByLabelText('Description')).toHaveValue('North light')
    expect(screen.getByRole('radio', { name: 'Built area' })).toBeChecked()
  })

  it('switches to the ingest view after a successful submit', async () => {
    const files = [
      {
        id: 'pl',
        kind: 'plan',
        filename: 'plan.pdf',
        size: 1,
        mime: 'application/pdf',
        status: 'pending',
        error_code: null,
        page_index: null,
      },
      ...[1, 2, 3].map((n) => ({
        id: `p${n}`,
        kind: 'photo',
        filename: `p${n}.jpg`,
        size: 1,
        mime: 'image/jpeg',
        status: 'pending',
        error_code: null,
        page_index: null,
      })),
    ]
    mock.apiFetch.mockImplementation((path: string, init?: { method?: string }) => {
      if (path.endsWith('/submit')) return Promise.resolve({ id: 'j', status: 'queued' })
      if (path.endsWith('/jobs/latest'))
        return Promise.resolve({ id: 'j', status: 'queued', error_code: null, files: [] })
      if (path.endsWith('/files')) return Promise.resolve({ files })
      return init?.method ? Promise.reject(new Error(path)) : Promise.resolve(project('draft'))
    })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Check my files' }))
    expect(
      await screen.findByText('Waiting to start…', { selector: 'p:not(.sr-only)' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Photos' })).not.toBeInTheDocument()
  })

  it('forgets the previous project when the id changes', async () => {
    answer()
    renderPage()
    await screen.findByRole('heading', { name: 'Loft' })
    await userEvent.click(screen.getByRole('link', { name: 'other' }))
    expect(screen.getByText('Loading project…')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Loft' })).not.toBeInTheDocument()
  })

  it('says so when the project does not exist', async () => {
    mock.apiFetch.mockRejectedValueOnce(new ApiRequestError(404, 'not_found', 'Project not found.'))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Project not found.')
  })

  it('cancels the request when the page unmounts', () => {
    let signal: AbortSignal | undefined
    mock.apiFetch.mockImplementationOnce((_path: string, init: { signal: AbortSignal }) => {
      signal = init.signal
      return new Promise(() => undefined)
    })
    renderPage().unmount()
    expect(signal?.aborted).toBe(true)
  })
})

describe('ProjectPage reading the result of the ingest', () => {
  const done = { id: 'j', status: 'done', error_code: null, files: [] }
  const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Each entry answers one GET of the project, in order (the last one repeats). */
  function ingestWith(reads: (() => unknown)[]) {
    let n = 0
    mock.apiFetch.mockImplementation((path: string) => {
      if (path.endsWith('/jobs/latest')) return Promise.resolve(done)
      if (path.endsWith('/files')) return Promise.resolve({ files: [] })
      const read = reads[Math.min(n++, reads.length - 1)]!
      return Promise.resolve().then(read)
    })
  }
  const ingesting = () => project('ingesting')
  const ready = () => project('ready')
  const down = () => {
    throw new ApiRequestError(0, 'network_error', 'Could not reach the server.')
  }
  const reads = () => mock.apiFetch.mock.calls.filter(([path]) => path === '/projects/p1').length

  it('keeps the view and reads again after 2 s when it still reads ingesting', async () => {
    ingestWith([ingesting, ingesting, ready])
    renderPage()
    await tick(100)
    expect(screen.getByRole('heading', { name: 'Checking your files' })).toBeInTheDocument()
    expect(reads()).toBe(2)
    await tick(2000)
    expect(screen.getByRole('heading', { name: 'Check your floor plan.' })).toBeInTheDocument()
  })

  it('keeps the view through network errors on the re-read', async () => {
    ingestWith([ingesting, down, ready])
    renderPage()
    await tick(100)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Checking your files' })).toBeInTheDocument()
    await tick(2000)
    expect(screen.getByRole('heading', { name: 'Check your floor plan.' })).toBeInTheDocument()
  })

  it('shows the error with Try again after 5 failed re-reads, and Try again reads once more', async () => {
    ingestWith([ingesting, down])
    renderPage()
    // One act per step: React renders the next read only when an act ends.
    for (let i = 0; i < 6; i++) await tick(2000)
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the server.')
    ingestWith([ready])
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click())
    await tick(100)
    expect(screen.getByRole('heading', { name: 'Check your floor plan.' })).toBeInTheDocument()
  })
})

describe('ProjectPage heading', () => {
  it.each(['draft', 'needs_fix'])(
    'hides the h1 visually in the upload view (%s)',
    async (status) => {
      answer(status)
      renderPage()
      expect(await screen.findByRole('heading', { name: 'Loft', level: 1 })).toHaveClass('sr-only')
    },
  )

  it('shows the project name as the h1 while it ingests', async () => {
    answer('ingesting')
    renderPage()
    const heading = await screen.findByRole('heading', { name: 'Loft', level: 1 })
    expect(heading).not.toHaveClass('sr-only')
  })

  it('shows the uploads read-only from step 02 and comes back to the same editor', async () => {
    answer('preflight')
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'mock back' }))
    expect(await screen.findByRole('heading', { name: 'Your uploads' })).toBeInTheDocument()
    expect(screen.queryByText(/editor for a/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Back to plan' }))
    expect(await screen.findByText('editor for a preflight project')).toBeInTheDocument()
  })

  it('reads the project again when the editor says it is stale', async () => {
    answer('preflight')
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'mock stale' }))
    await waitFor(() =>
      expect(mock.apiFetch.mock.calls.filter(([path]) => path === '/projects/p1')).toHaveLength(2),
    )
  })

  it.each(['ready', 'analyzing', 'preflight', 'approved'])(
    'shows the title of step 02 as the h1, and the editor, when %s',
    async (status) => {
      answer(status)
      renderPage()
      expect(await screen.findByText(`editor for a ${status} project`)).toBeInTheDocument()
      const heading = screen.getByRole('heading', { name: 'Check your floor plan.', level: 1 })
      expect(heading).not.toHaveClass('sr-only')
      expect(screen.queryByRole('heading', { name: 'Photos' })).not.toBeInTheDocument()
    },
  )
})

describe('ProjectPage while the project is analyzing', () => {
  const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => vi.useRealTimers())

  const reads = () => mock.apiFetch.mock.calls.filter(([path]) => path === '/projects/p1').length
  /** The project reads `analyzing` for `n` reads and `ready` after; the job is `job`. */
  function analyzing(n: number, job: object = { status: 'running', stale: false }) {
    let read = 0
    mock.apiFetch.mockImplementation((path: string) => {
      if (path.includes('/jobs/latest')) return Promise.resolve(job)
      if (path === '/projects/p1')
        return Promise.resolve(project(read++ < n ? 'analyzing' : 'ready'))
      return new Promise(() => undefined)
    })
  }

  it('reads the project every 2 s until it is ready, then stops', async () => {
    analyzing(2)
    renderPage()
    await tick(100)
    expect(screen.getByText('editor for a analyzing project')).toBeInTheDocument()
    await tick(2000)
    expect(screen.getByText('editor for a analyzing project')).toBeInTheDocument()
    await tick(2000)
    expect(screen.getByText('editor for a ready project')).toBeInTheDocument()
    const before = reads()
    await tick(10_000)
    expect(reads()).toBe(before)
  })

  it('asks the editor to offer Continue without suggestions when the job is stale', async () => {
    analyzing(99, { status: 'running', stale: true })
    renderPage()
    await tick(100) // React renders the project, and only then starts to poll
    await tick(2100)
    expect(screen.getByText('mock stuck')).toBeInTheDocument()
  })

  it('asks for it after 3 minutes of analyzing', async () => {
    analyzing(999)
    renderPage()
    await tick(100)
    await tick(170_000)
    expect(screen.queryByText('mock stuck')).not.toBeInTheDocument()
    await tick(10_000)
    expect(screen.getByText('mock stuck')).toBeInTheDocument()
  })

  it('keeps the view when a read of the poll fails, and the next tick reads again', async () => {
    let read = 0
    mock.apiFetch.mockImplementation((path: string) => {
      if (path.includes('/jobs/latest')) return Promise.resolve({ status: 'running', stale: false })
      if (path !== '/projects/p1') return new Promise(() => undefined)
      read += 1
      if (read === 2) return Promise.reject(new ApiRequestError(0, 'network_error', 'Offline.'))
      return Promise.resolve(project(read < 4 ? 'analyzing' : 'ready'))
    })
    renderPage()
    await tick(100)
    await tick(2000) // the failed read
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('editor for a analyzing project')).toBeInTheDocument()
    await tick(2000)
    await tick(2000)
    expect(screen.getByText('editor for a ready project')).toBeInTheDocument()
  })

  it('leaves no timer behind when the page unmounts', async () => {
    analyzing(99)
    const { unmount } = renderPage()
    await tick(100)
    await tick(2100)
    const before = reads()
    unmount()
    await tick(10_000)
    expect(reads()).toBe(before)
  })
})
