import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PreflightHeader } from './PreflightHeader'

const steps = () => within(screen.getByRole('list', { name: 'Progress' })).getAllByRole('listitem')

describe('PreflightHeader', () => {
  it('is phase 02 while the plan is checked', () => {
    render(<PreflightHeader />)
    expect(steps()[1]).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText('Phase 02 / 03')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Check your floor plan.' })).toBeVisible()
  })

  it('is phase 03 when the tour is open, with a title for the tour and the download', () => {
    render(<PreflightHeader phase="tour" />)
    expect(steps()[2]).toHaveAttribute('aria-current', 'step')
    expect(steps()[1]).not.toHaveAttribute('aria-current')
    expect(screen.getByText('Phase 03 / 03')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('Phase 3 of 3')).toHaveClass('sr-only')
    expect(screen.getByRole('heading', { level: 1, name: 'Walk through your tour.' })).toBeVisible()
    expect(screen.getByText(/download it/)).toBeInTheDocument()
    expect(screen.queryByText(/Trace walls/)).not.toBeInTheDocument()
  })
})
