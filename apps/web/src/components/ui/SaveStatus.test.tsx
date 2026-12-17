import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SaveStatus } from './SaveStatus'

describe('SaveStatus, the states the pre-flight editor adds', () => {
  it.each([
    ['conflict', 'Changes not saved: reload the plan'],
    ['invalid', 'Changes not saved: fix the marked items'],
  ] as const)('announces %s assertively, like an error', (status, text) => {
    render(<SaveStatus status={status} />)
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
})
