import { describe, expect, test } from 'vitest'
import { asThumbUrl, type ThumbUrl } from './thumb-url'

const show = (url: ThumbUrl) => url.length

describe('ThumbUrl', () => {
  test('is a plain string once marked, and an unmarked one is refused by the type', () => {
    const url = asThumbUrl('https://example.test/thumb.jpg')
    expect(url).toBe('https://example.test/thumb.jpg')
    show(url)
    // @ts-expect-error an original (or any plain string) cannot stand for a thumbnail
    show('https://example.test/original.jpg')
  })
})
