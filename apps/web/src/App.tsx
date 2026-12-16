import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { RequireAuth } from './auth/RequireAuth'
import { AppShell } from './layout/AppShell'
import { AuthPage } from './pages/AuthPage'
import { NotFound } from './pages/NotFound'
import { ProjectPage } from './pages/ProjectPage'
import { ProjectsPage } from './pages/ProjectsPage'

// The gallery and the 3D scene and pre-flight pages are dev and e2e only. The import sits in the dead branch so production builds
// drop the chunk (scripts/check-no-dev-routes.mjs fails CI if it ever ships).
const galleryEnabled = import.meta.env.DEV || import.meta.env.MODE === 'e2e'
const UiGallery = galleryEnabled ? lazy(() => import('./dev/UiGallery')) : null
const SceneDevPage = galleryEnabled ? lazy(() => import('./dev/SceneDevPage')) : null
const PreflightDevPage = galleryEnabled ? lazy(() => import('./dev/PreflightDevPage')) : null

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage key="login" mode="login" />} />
      <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
      {UiGallery && (
        <Route
          path="/dev/ui"
          element={
            <Suspense fallback={null}>
              <UiGallery />
            </Suspense>
          }
        />
      )}
      {SceneDevPage && (
        <Route
          path="/dev/scene"
          element={
            <Suspense fallback={null}>
              <SceneDevPage />
            </Suspense>
          }
        />
      )}
      {PreflightDevPage && (
        <Route
          path="/dev/preflight"
          element={
            <Suspense fallback={null}>
              <PreflightDevPage />
            </Suspense>
          }
        />
      )}
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route path="/" element={<Navigate to="/projects" replace />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectPage />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
