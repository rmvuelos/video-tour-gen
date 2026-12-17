// Stand-in thumbnails for /dev/preflight: the real ones are derivatives from storage.
import { asThumbUrl, type ThumbUrl } from '../lib/preflight/thumb-url'
import type { Scene } from '../lib/scene/schema'

const TINTS = ['#c9b8a4', '#a9bfb0', '#b4b9d1', '#d6bcb4']

/** One flat-coloured SVG data URL per photo of the scene, by file id, with its number on it. */
export function syntheticPhotoThumbs(scene: Scene): Record<string, ThumbUrl> {
  return Object.fromEntries(
    scene.photos.map((photo, i) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="${TINTS[i % TINTS.length]}"/><text x="48" y="58" font-size="32" text-anchor="middle" fill="#342820">${i + 1}</text></svg>`
      return [photo.fileId, asThumbUrl(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`)]
    }),
  )
}
