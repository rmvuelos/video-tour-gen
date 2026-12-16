// A fake floor plan for /dev/preflight, drawn from the scene itself: no photos, no real plan.
import { mToPx } from '../lib/scene/geometry'
import type { Scene } from '../lib/scene/schema'

const INK = '#5b5048'
const PAPER = '#ffffff'

/** An SVG data URL the size of the scene's plan, with its walls as grey lines. */
export function syntheticPlanUrl(scene: Scene): string {
  const { plan } = scene
  if (!plan) {
    return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="${PAPER}"/></svg>`)}`
  }
  const lines = scene.levels[0]!.walls.map((wall) => {
    const [a, b] = [mToPx(wall.a, plan.calibration), mToPx(wall.b, plan.calibration)]
    const width = wall.thicknessM / plan.calibration.metersPerPx
    return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${INK}" stroke-width="${width}"/>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.widthPx}" height="${plan.heightPx}"><rect width="100%" height="100%" fill="${PAPER}"/>${lines.join('')}</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
