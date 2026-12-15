import { fireEvent, render, screen, within } from '@testing-library/react'
import { BufferGeometry } from 'three'
import { afterEach, describe, expect, test, vi } from 'vitest'
import fixture from '../../../../../shared/scene/fixtures/valid/small-flat.json'
import type { Scene } from '../../lib/scene/schema'
import { SceneView } from './SceneView'

// jsdom has no WebGL: the canvas is replaced by a placeholder.
vi.mock('@react-three/fiber', () => ({
  Canvas: () => <div data-testid="canvas" />,
  useThree: () => ({}),
  useFrame: () => {},
}))

const scene = fixture as unknown as Scene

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

describe('SceneView modes', () => {
  const pressed = (name: string) =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed')
  const enterWalk = () => fireEvent.click(screen.getByRole('button', { name: 'Walk' }))
  const keyW = () => new KeyboardEvent('keydown', { code: 'KeyW', cancelable: true, bubbles: true })

  test('starts in orbit with a visible switch between Orbit and Walk', () => {
    render(<SceneView scene={scene} />)
    expect(pressed('Orbit')).toBe('true')
    expect(pressed('Walk')).toBe('false')
    expect(screen.queryByRole('application')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /walk forward/i })).not.toBeInTheDocument()
  })

  test('Walk makes the view a focused, described, keyboard-operable surface', () => {
    render(<SceneView scene={scene} />)
    enterWalk()
    expect(pressed('Walk')).toBe('true')
    expect(pressed('Orbit')).toBe('false')
    const surface = screen.getByRole('application', { name: /3D view of the floor plan/i })
    expect(surface).toHaveAttribute('tabindex', '0')
    expect(surface).toHaveFocus()
    expect(surface).toHaveAccessibleDescription(/W and S.*arrow keys.*A and D.*Q and E.*drag/i)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /hold to walk forward/i })).toBeInTheDocument()
  })

  test('has a polite live region (present from the start, empty) and says the focus moves to the view', () => {
    render(<SceneView scene={scene} />)
    const region = document.querySelector('[aria-live]')!
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toBeEmptyDOMElement()
    enterWalk()
    expect(screen.getByRole('application')).toHaveAccessibleDescription(
      /moves the focus to the view/i,
    )
  })

  test('going back to Orbit restores the image view', () => {
    render(<SceneView scene={scene} />)
    enterWalk()
    fireEvent.click(screen.getByRole('button', { name: 'Orbit' }))
    expect(screen.getByRole('img')).toBeInTheDocument()
    expect(screen.queryByRole('application')).not.toBeInTheDocument()
  })

  test('walk keys are handled only in Walk mode', () => {
    render(<SceneView scene={scene} />)
    const orbitSurface = screen.getByRole('img')
    expect(orbitSurface.dispatchEvent(keyW())).toBe(true)
    enterWalk()
    expect(screen.getByRole('application').dispatchEvent(keyW())).toBe(false)
  })

  test('removes the walk listeners when leaving Walk and on unmount', () => {
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener')
    const { unmount } = render(<SceneView scene={scene} />)
    enterWalk()
    const surface = screen.getByRole('application')
    const keys = () => remove.mock.calls.filter(([type]) => type === 'keydown').length
    fireEvent.click(screen.getByRole('button', { name: 'Orbit' }))
    expect(keys()).toBe(1)
    enterWalk()
    unmount()
    expect(keys()).toBe(2)
    expect(surface.dispatchEvent(keyW())).toBe(true)
  })
})
