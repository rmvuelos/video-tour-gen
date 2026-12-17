import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { PreflightProvider } from '../../lib/preflight/context'
import { smallFlat } from '../../lib/preflight/test-scene'
import { PlanCanvas } from './PlanCanvas'

const wall = smallFlat.levels[0]!.walls[0]!
const room = smallFlat.levels[0]!.rooms[0]!

function setup(props: Partial<React.ComponentProps<typeof PlanCanvas>> = {}) {
  render(
    <PreflightProvider initialScene={smallFlat}>
      <PlanCanvas planUrl="/plan.png" widthPx={2400} heightPx={1200} {...props} />
    </PreflightProvider>,
  )
}

describe('PlanCanvas problems', () => {
  test('rings the elements the server rejected and says so in their names', () => {
    setup({ problems: [`wall:${wall.id}`, `room:${room.id}`] })
    const rings = document.querySelectorAll('[data-halo="problem"]')
    expect(rings).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^Wall 1,.*has a problem/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /has a problem/ })).toHaveLength(2)
  })

  test('marks nothing when there are no problems', () => {
    setup()
    expect(document.querySelector('[data-halo="problem"]')).toBeNull()
    expect(screen.queryByRole('button', { name: /has a problem/ })).toBeNull()
  })

  test('tells when the plan image does not load', () => {
    const onPlanError = vi.fn()
    setup({ onPlanError })
    fireEvent.error(document.querySelector('image')!)
    expect(onPlanError).toHaveBeenCalledOnce()
  })
})
