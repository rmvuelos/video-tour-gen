import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import type { SceneInput } from '../../lib/scene3d/types'
import { SceneView } from './SceneView'

// jsdom has no WebGL: the canvas is replaced by a placeholder.
vi.mock('@react-three/fiber', () => ({
  Canvas: () => <div data-testid="canvas" />,
  useThree: () => ({}),
}))

describe('SceneView', () => {
  test('exposes the canvas as an image with a descriptive label', () => {
    render(<SceneView scene={fixture as unknown as SceneInput} />)
    const img = screen.getByRole('img', { name: /3D view of the floor plan.*3 rooms.*32 m²/i })
    expect(img).toContainElement(screen.getByTestId('canvas'))
  })

  test('lists every room with its area as text', () => {
    render(<SceneView scene={fixture as unknown as SceneInput} />)
    expect(screen.getByText('Salón-cocina: 20 m²')).toBeInTheDocument()
    expect(screen.getByText('Dormitorio: 7.2 m²')).toBeInTheDocument()
    expect(screen.getByText('Baño: 4.8 m²')).toBeInTheDocument()
  })
})
