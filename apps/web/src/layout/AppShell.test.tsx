import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useParams } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ signOut: vi.fn(), session: undefined as unknown }))
vi.mock('../lib/supabase', () => ({ getSupabase: () => ({ auth: { signOut: mock.signOut } }) }))
vi.mock('../auth/session', () => ({ useSession: () => mock.session }))

import { PageTitle } from '../components/PageTitle'
import { useProjectCrumb } from '../lib/use-project-crumb'
import { AppShell } from './AppShell'

beforeEach(() => {
  mock.signOut.mockReset()
  mock.session = { user: { email: 'adri.martin@example.test' } }
})

function NamedDetail() {
  useProjectCrumb('Arles bedroom')
  return <PageTitle>Detail page</PageTitle>
}

/** Supplies a name only for project "a": any other project is still loading. */
function SwitchingDetail() {
  const { id } = useParams()
  return id === 'a' ? (
    <>
      <NamedDetail />
      <Link to="/projects/b">to b</Link>
    </>
  ) : (
    <>
      <PageTitle>Other page</PageTitle>
      <Link to="/projects">to list</Link>
    </>
  )
}

function renderAt(path: string, detail = <PageTitle>Detail page</PageTitle>) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/projects" element={<PageTitle>List page</PageTitle>} />
          <Route path="/projects/:id" element={detail} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('AppShell', () => {
  it('renders the routed page inside the main landmark', () => {
    renderAt('/projects')
    expect(
      within(screen.getByRole('main')).getByRole('heading', { name: 'List page' }),
    ).toBeInTheDocument()
  })

  it('shows the signed-in user at the foot of the sidebar', () => {
    renderAt('/projects')
    expect(screen.getByText('adri.martin')).toBeInTheDocument()
    expect(screen.getAllByText('AD').length).toBeGreaterThan(0)
  })

  it('marks My projects as the current page on the list', () => {
    renderAt('/projects')
    expect(screen.getByRole('link', { name: 'My projects' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('keeps My projects current on a project page, never Upload assets', () => {
    renderAt('/projects/abc')
    expect(screen.getByRole('link', { name: 'My projects' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: /Upload assets/ })).not.toHaveAttribute('aria-current')
  })

  it('shows the breadcrumb for the current route', () => {
    renderAt('/projects/abc')
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }))
    expect(crumbs.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects')
    expect(crumbs.getByText('Project')).toHaveAttribute('aria-current', 'page')
  })

  it('navigates without a reload when a sidebar link is clicked', async () => {
    renderAt('/projects/abc')
    await userEvent.click(screen.getByRole('link', { name: 'My projects' }))
    expect(screen.getByRole('heading', { name: 'List page' })).toBeInTheDocument()
  })

  it('moves focus to the new page heading after navigating', async () => {
    renderAt('/projects/abc')
    await userEvent.click(screen.getByRole('link', { name: 'My projects' }))
    expect(screen.getByRole('heading', { name: 'List page' })).toHaveFocus()
  })

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }])(
    'leaves a modified click %j to the browser, to open another tab',
    (init) => {
      renderAt('/projects/abc')
      const link = screen.getByRole('link', { name: 'My projects' })
      // fireEvent returns false when the handler called preventDefault.
      const untouched = fireEvent.click(link, init)
      expect(untouched).toBe(true)
      expect(screen.getByRole('heading', { name: 'Detail page' })).toBeInTheDocument()
    },
  )

  it('signs out of this browser only', async () => {
    renderAt('/projects')
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(mock.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('falls back to a neutral name when the session has no email', () => {
    mock.session = { user: {} }
    renderAt('/projects')
    expect(screen.getByText('You')).toBeInTheDocument()
  })

  it('shows the project name in the last crumb once the page supplies it', () => {
    renderAt('/projects/abc', <NamedDetail />)
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }))
    expect(crumbs.getByText('Arles bedroom')).toHaveAttribute('aria-current', 'page')
    expect(crumbs.queryByText('Project')).not.toBeInTheDocument()
  })
})

describe('AppShell project crumb', () => {
  const crumbs = () => within(screen.getByRole('navigation', { name: 'Breadcrumb' }))

  it('does not keep the previous project name for the next project', async () => {
    renderAt('/projects/a', <SwitchingDetail />)
    expect(crumbs().getByText('Arles bedroom')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'to b' }))
    expect(crumbs().queryByText('Arles bedroom')).not.toBeInTheDocument()
    expect(crumbs().getByText('Project')).toHaveAttribute('aria-current', 'page')
  })

  it('clears the name when going back to the list', async () => {
    renderAt('/projects/b', <SwitchingDetail />)
    await userEvent.click(screen.getByRole('link', { name: 'to list' }))
    expect(crumbs().queryByText('Arles bedroom')).not.toBeInTheDocument()
    expect(crumbs().queryByText('Project')).not.toBeInTheDocument()
  })
})

describe('AppShell below the nav breakpoint', () => {
  beforeEach(() => {
    // jsdom has no CSS: the token and matchMedia stand in for the stylesheet and the viewport.
    document.documentElement.style.setProperty('--breakpoint-nav', '64rem')
    window.matchMedia = vi.fn((media: string) => ({
      matches: true,
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia
  })
  afterEach(() => {
    document.documentElement.style.removeProperty('--breakpoint-nav')
    // @ts-expect-error jsdom does not define it, so it is removed to leave it that way
    delete window.matchMedia
  })

  const menuButton = () => screen.getByRole('button', { name: 'Open menu' })

  it('hides the sidebar behind a collapsed menu button', () => {
    renderAt('/projects')
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens a modal menu, moves the focus into it and makes the page inert', async () => {
    renderAt('/projects')
    await userEvent.click(menuButton())
    const dialog = screen.getByRole('dialog', { name: 'Main menu' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Close menu' })).toHaveFocus()
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    expect(menuButton()).toHaveAttribute('aria-controls', dialog.id)
    expect(screen.getByRole('main').closest('[inert]')).not.toBeNull()
  })

  it('closes with Escape and gives the focus back to the menu button', async () => {
    renderAt('/projects')
    await userEvent.click(menuButton())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(menuButton()).toHaveFocus()
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('main').closest('[inert]')).toBeNull()
  })

  it('closes with its close button', async () => {
    renderAt('/projects')
    await userEvent.click(menuButton())
    await userEvent.click(screen.getByRole('button', { name: 'Close menu' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(menuButton()).toHaveFocus()
  })

  it('closes when the page behind it is clicked', async () => {
    renderAt('/projects')
    await userEvent.click(menuButton())
    await userEvent.click(document.querySelector('[data-drawer-scrim]')!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the Tab focus inside the menu', async () => {
    renderAt('/projects')
    await userEvent.click(menuButton())
    const dialog = screen.getByRole('dialog')
    const stops = within(dialog).getAllByRole('button').concat(within(dialog).getAllByRole('link'))
    stops.at(-1)?.focus()
    const last = document.activeElement as HTMLElement
    await userEvent.tab()
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    expect(document.activeElement).not.toBe(last)
    await userEvent.tab({ shift: true })
    await userEvent.tab({ shift: true })
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
  })

  it('closes after choosing a page and leaves the focus on its heading', async () => {
    renderAt('/projects/abc')
    await userEvent.click(menuButton())
    await userEvent.click(screen.getByRole('link', { name: 'My projects' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'List page' })).toHaveFocus()
  })
})
