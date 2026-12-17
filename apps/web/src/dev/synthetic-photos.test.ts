import { describe, expect, test } from 'vitest'
import { smallFlat } from '../lib/preflight/test-scene'
import { syntheticPhotoThumbs } from './synthetic-photos'

describe('syntheticPhotoThumbs', () => {
  test('gives every photo of the scene its own image, numbered', () => {
    const thumbs = syntheticPhotoThumbs(smallFlat)
    expect(Object.keys(thumbs)).toEqual(smallFlat.photos.map((p) => p.fileId))
    expect(new Set(Object.values(thumbs)).size).toBe(smallFlat.photos.length)
    for (const url of Object.values(thumbs)) {
      expect(url).toMatch(/^data:image\/svg\+xml;utf8,/)
    }
    expect(decodeURIComponent(thumbs[smallFlat.photos[1]!.fileId]!)).toContain('>2<')
  })
})
