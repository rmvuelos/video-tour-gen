import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SaveStatus } from './SaveStatus'

describe('SaveStatus, the states the pre-flight editor adds', () => {
  it('announces an invalid draft assertively, like an error', () => {
    render(<SaveStatus status="invalid" />)
    expect(screen.getByRole('alert')).toHaveTextContent('Changes not saved: fix the marked items')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows a conflict without announcing it: the alert next to it already does', () => {
    render(<SaveStatus status="conflict" />)
    expect(screen.getByText('Changes not saved: reload the plan')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
})
