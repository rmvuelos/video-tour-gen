import { describe, expect, test } from 'vitest'
import { smallFlat } from '../lib/preflight/test-scene'
import { syntheticPlanUrl } from './synthetic-plan'

const decode = (url: string) => decodeURIComponent(url.replace('data:image/svg+xml;utf8,', ''))

describe('syntheticPlanUrl', () => {
  const svg = decode(syntheticPlanUrl(smallFlat))

  test('is an SVG data URL with the size of the plan', () => {
    expect(syntheticPlanUrl(smallFlat)).toMatch(/^data:image\/svg\+xml;utf8,/)
    expect(svg).toContain('width="2400"')
    expect(svg).toContain('height="1200"')
  })

  test('draws one line per wall, in pixels of the plan', () => {
    expect(svg.match(/<line /g)).toHaveLength(6)
    // the south wall: (0,0) m -> (200,1100) px, (8,0) m -> (2200,1100) px
    expect(svg).toContain('x1="200" y1="1100" x2="2200" y2="1100"')
  })

  test('a scene without a plan gets a blank sheet', () => {
    const blank = decode(syntheticPlanUrl({ ...smallFlat, plan: null }))
    expect(blank).toContain('<svg')
    expect(blank).not.toContain('<line')
  })
})
