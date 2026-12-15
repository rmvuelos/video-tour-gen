import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three'
import type { Point } from '../scene/schema'

export function polygonAreaM2(polygon: readonly Point[]): number {
  const twice = polygon.reduce((sum, [x, y], i) => {
    const [nx, ny] = polygon[(i + 1) % polygon.length]!
    return sum + (x * ny - nx * y)
  }, 0)
  return Math.abs(twice) / 2
}

/** Floor at y = 0, triangulated with earcut (via ShapeUtils), at (x, 0, -y), facing up. */
export function roomFloorGeometry(polygon: readonly Point[]): BufferGeometry {
  const faces = ShapeUtils.triangulateShape(
    polygon.map(([x, y]) => new Vector2(x, y)),
    [],
  )
  // Seen from above the plan keeps its orientation (+Y up), so up-facing means counter-clockwise.
  const indices = faces.flatMap(([a, b, c]) => {
    const ccw = triangleArea(polygon[a!]!, polygon[b!]!, polygon[c!]!) > 0
    return ccw ? [a!, b!, c!] : [a!, c!, b!]
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      polygon.flatMap(([x, y]) => [x, 0, -y]),
      3,
    ),
  )
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function triangleArea(a: Point, b: Point, c: Point): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}
