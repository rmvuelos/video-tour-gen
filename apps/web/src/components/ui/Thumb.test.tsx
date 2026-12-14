import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Thumb } from './Thumb'

describe('Thumb', () => {
  it('crops a photo to fill the tile', () => {
    const { container } = render(<Thumb src="blob:photo" />)
    expect(container.querySelector('img')).toHaveClass('object-cover')
  })

  it('shows a whole floor plan instead of cropping its centre', () => {
    const { container } = render(<Thumb src="blob:plan" contain />)
    expect(container.querySelector('img')).toHaveClass('object-contain')
    expect(container.querySelector('img')).not.toHaveClass('object-cover')
  })
})
