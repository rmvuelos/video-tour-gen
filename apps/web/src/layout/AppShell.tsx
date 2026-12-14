import { useCallback, useId, useMemo, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { useSession } from '../auth/session'
import menu from '../assets/icons/menu.svg'
import { Avatar } from '../components/ui/Avatar'
import { Breadcrumb } from '../components/ui/Breadcrumb'
import { Drawer } from '../components/ui/Drawer'
import { Icon } from '../components/ui/Icon'
import { Sidebar } from '../components/ui/Sidebar'
import { getSupabase } from '../lib/supabase'
import { useNavCollapsed } from '../lib/use-nav-collapsed'
import type { ProjectCrumb } from '../lib/use-project-crumb'

// shortcut: the uploader lives at /projects/:id, but the sidebar has no current project; it points at the list.
const HREFS = { upload: '/projects', projects: '/projects' }

function userLabel(email: string | undefined) {
  const name = email?.split('@')[0] || 'You'
  return { name, initials: name.slice(0, 2).toUpperCase() }
}

// crumbs come from the path; a project page supplies its name (useProjectCrumb), "Project" until then.
function crumbsFor(pathname: string, projectName: string | undefined) {
  const root = [{ label: 'Workspace' }, { label: 'Projects', href: '/projects' }]
  return pathname.startsWith('/projects/') ? [...root, { label: projectName ?? 'Project' }] : root
}

/** Authenticated layout: sidebar and header around the routed page. */
export function AppShell() {
  const session = useSession()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const user = userLabel(session?.user.email)
  const [crumb, setCrumb] = useState<ProjectCrumb>()
  // Stable, so the page's effect does not run again on every shell render.
  const outletContext = useMemo(() => ({ setCrumb }), [])
  // A name for another route (the previous project, one frame late) is ignored.
  const projectName = crumb?.path === pathname ? crumb.name : undefined
  // Below the nav breakpoint the sidebar is a menu (D-28). It is open for one path only, so any
  // navigation (a link, back) closes it.
  const collapsed = useNavCollapsed()
  const [menuPath, setMenuPath] = useState<string>()
  const menuId = useId()
  const open = collapsed && menuPath === pathname
  const closeMenu = useCallback(() => setMenuPath(undefined), [])

  const sidebar = (
    <Sidebar
      current="projects"
      hrefs={HREFS}
      user={user}
      onNavigate={(id, event) => {
        // Ctrl/Cmd/Shift-click and middle click keep the browser default (new tab or window).
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return
        event.preventDefault()
        closeMenu()
        void navigate(HREFS[id])
      }}
    />
  )

  return (
    <div className="flex min-h-screen bg-canvas text-fg">
      {!collapsed && sidebar}
      <div
        inert={open}
        className="flex min-w-0 flex-1 flex-col px-gutter-sm sm:px-gutter-md nav:pr-10 nav:pl-gutter"
      >
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line nav:h-25 nav:gap-6">
          <div className="flex min-w-0 items-center gap-3">
            {collapsed && (
              <button
                type="button"
                aria-label="Open menu"
                aria-expanded={open}
                aria-controls={menuId}
                aria-haspopup="dialog"
                onClick={() => setMenuPath(pathname)}
                className="inline-flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-control bg-control text-fg hover:bg-control-hover"
              >
                <Icon src={menu} />
              </button>
            )}
            <Breadcrumb items={crumbsFor(pathname, projectName)} className="min-w-0" />
          </div>
          <div className="flex shrink-0 items-center gap-3 sm:gap-6">
            <button
              type="button"
              onClick={() => void getSupabase().auth.signOut({ scope: 'local' })}
              className="min-h-6 cursor-pointer rounded-control px-2 text-label font-medium text-fg underline"
            >
              Sign out
            </button>
            <Avatar
              variant="solid"
              initials={user.initials}
              aria-hidden="true"
              className="max-sm:hidden"
            />
          </div>
        </header>
        <main className="flex-1 py-6 nav:py-10">
          {/* key: a new route remounts the page, so its heading takes focus again */}
          <Outlet key={pathname} context={outletContext} />
        </main>
      </div>
      {open && (
        <Drawer id={menuId} label="Main menu" onClose={closeMenu}>
          {sidebar}
        </Drawer>
      )}
    </div>
  )
}
