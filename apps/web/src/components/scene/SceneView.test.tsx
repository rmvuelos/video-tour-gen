import { render, screen, within } from '@testing-library/react'
import { BufferGeometry } from 'three'
import { afterEach, describe, expect, test, vi } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import type { SceneInput } from '../../lib/scene3d/types'
import { SceneView } from './SceneView'

// jsdom has no WebGL: the canvas is replaced by a placeholder.
vi.mock('@react-three/fiber', () => ({
  Canvas: () => <div data-testid="canvas" />,
  useThree: () => ({}),
}))

const scene = fixture as unknown as SceneInput

afterEach(() => vi.restoreAllMocks())

describe('SceneView', () => {
  test('exposes the canvas as an image with a descriptive label', () => {
    render(<SceneView scene={scene} />)
    const img = screen.getByRole('img', { name: /3D view of the floor plan.*3 rooms.*32 m²/i })
    expect(img).toContainElement(screen.getByTestId('canvas'))
  })

  test('does not promise controls the canvas cannot offer by keyboard', () => {
    render(<SceneView scene={scene} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).not.toMatch(/drag/i)
  })

  test('lists every room with its area as text, in a labelled list', () => {
    render(<SceneView scene={scene} />)
    const list = screen.getByRole('list', { name: 'Rooms' })
    expect(within(list).getByText('Salón-cocina: 20 m²')).toBeInTheDocument()
    expect(within(list).getByText('Dormitorio: 7.2 m²')).toBeInTheDocument()
    expect(within(list).getByText('Baño: 4.8 m²')).toBeInTheDocument()
  })

  test('frees the geometries when the scene changes and on unmount', () => {
    const dispose = vi.spyOn(BufferGeometry.prototype, 'dispose')
    const { rerender, unmount } = render(<SceneView scene={scene} />)
    expect(dispose).not.toHaveBeenCalled()
    const other = { ...scene } // new identity: the geometry is rebuilt
    rerender(<SceneView scene={other} />)
    const perScene = 6 + 3 // walls + rooms
    expect(dispose).toHaveBeenCalledTimes(perScene)
    unmount()
    expect(dispose).toHaveBeenCalledTimes(2 * perScene)
  })
})
