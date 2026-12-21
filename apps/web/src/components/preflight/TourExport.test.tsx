import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../lib/api'
import { smallFlat } from '../../lib/preflight/test-scene'
import type { Scene } from '../../lib/scene/schema'

const api = vi.hoisted(() => ({ getSceneVersion: vi.fn() }))
vi.mock('../../lib/scene', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/scene')>()),
  ...api,
}))
vi.mock('../scene/SceneView', () => ({ SceneView: () => <div data-testid="scene-3d" /> }))
const exporters = vi.hoisted(() => ({ exportSceneGlb: vi.fn(), exportSceneZip: vi.fn() }))
vi.mock('../../lib/scene3d/export-glb', () => ({ exportSceneGlb: exporters.exportSceneGlb }))
vi.mock('../../lib/scene3d/export-scene-zip', () => ({ exportSceneZip: exporters.exportSceneZip }))

import { TourView } from './TourView'

const downloads: { name: string; blob: Blob }[] = []
const blobs = new Map<string, Blob>()

beforeEach(() => {
  api.getSceneVersion.mockReset()
  exporters.exportSceneGlb.mockReset()
  exporters.exportSceneZip.mockReset()
  downloads.length = 0
  blobs.clear()
  api.getSceneVersion.mockResolvedValue({ scene: smallFlat })
  exporters.exportSceneGlb.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer)
  exporters.exportSceneZip.mockResolvedValue(new Uint8Array([4, 5]))
  let n = 0
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${n++}`
    blobs.set(url, blob)
    return url
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ name: this.download, blob: blobs.get(this.href)! })
  })
})

const setup = () => {
  const user = userEvent.setup()
  render(<TourView projectId="project-secret-1" version={3} onBack={() => {}} />)
  return user
}
const glbButton = () => screen.findByRole('button', { name: /Download GLB/ })
const zipButton = () => screen.findByRole('button', { name: /Download ZIP/ })

describe('the export buttons', () => {
  it('are reachable with Tab once the scene is loaded', async () => {
    const user = setup()
    await glbButton()
    await user.tab() // Back to plan
    await user.tab()
    expect(await glbButton()).toHaveFocus()
    await user.tab()
    expect(await zipButton()).toHaveFocus()
  })

  it('are not there while loading', () => {
    api.getSceneVersion.mockReturnValue(new Promise(() => {}))
    setup()
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull()
  })

  it('are not there when the tour failed to load', async () => {
    api.getSceneVersion.mockRejectedValue(new ApiRequestError(500, 'x', 'x'))
    setup()
    await screen.findByText('We could not load your 3D tour.')
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull()
  })
})

describe('downloading', () => {
  it('saves tour-v<version>.glb from the approved scene, without the project id', async () => {
    const user = setup()
    await user.click(await glbButton())
    await waitFor(() => expect(downloads).toHaveLength(1))
    const scene = exporters.exportSceneGlb.mock.calls[0]![0] as Scene
    expect(scene).toEqual(smallFlat)
    expect(exporters.exportSceneGlb.mock.calls[0]![1]).toBe(3)
    expect(downloads[0]!.name).toBe('tour-v3.glb')
    expect(downloads[0]!.blob.type).toBe('model/gltf-binary')
    expect(downloads[0]!.name).not.toContain('project-secret-1')
    expect(URL.revokeObjectURL).toHaveBeenCalled()
  })

  it('saves tour-v<version>.zip', async () => {
    const user = setup()
    await user.click(await zipButton())
    await waitFor(() => expect(downloads).toHaveLength(1))
    expect(exporters.exportSceneZip).toHaveBeenCalledWith(smallFlat, 3)
    expect(downloads[0]!.name).toBe('tour-v3.zip')
    expect(downloads[0]!.blob.type).toBe('application/zip')
  })
})

describe('while preparing', () => {
  it('says so, stays focusable, announces the end and allows one export at a time', async () => {
    let finish!: (value: ArrayBuffer) => void
    exporters.exportSceneGlb.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const user = setup()
    const button = await glbButton()
    await user.click(button)
    expect(await screen.findByRole('button', { name: /Preparing/ })).toBe(button)
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status', { name: '' })).toBeInTheDocument()
    expect(screen.getByText(/Preparing your GLB/)).toBeInTheDocument()
    await user.click(button)
    await user.click(await zipButton())
    expect(exporters.exportSceneGlb).toHaveBeenCalledOnce()
    expect(exporters.exportSceneZip).not.toHaveBeenCalled()
    finish(new ArrayBuffer(4))
    expect(await screen.findByText(/Your GLB is ready/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download GLB' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })
})

describe('when the export fails', () => {
  it('shows an error with Try again, which retries, and keeps the focus', async () => {
    exporters.exportSceneZip.mockRejectedValueOnce(new Error('boom'))
    const user = setup()
    await user.click(await zipButton())
    expect(await screen.findByText('We could not prepare your ZIP.')).toBeInTheDocument()
    expect(downloads).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(downloads).toHaveLength(1))
    expect(exporters.exportSceneZip).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'Download ZIP' })).toHaveFocus()
  })

  it('names the GLB when the GLB fails', async () => {
    exporters.exportSceneGlb.mockRejectedValueOnce(new Error('boom'))
    const user = setup()
    await user.click(await glbButton())
    expect(await screen.findByText('We could not prepare your GLB.')).toBeInTheDocument()
  })
})
