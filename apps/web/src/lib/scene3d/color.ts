import { Color } from 'three'

export type LinearRgb = readonly [number, number, number]

/** `#RRGGBB` (sRGB) to linear RGB, as glTF `baseColorFactor` expects. */
export function linearColor(colorHex: string): LinearRgb {
  const { r, g, b } = new Color().setHex(parseInt(colorHex.slice(1), 16))
  return [r, g, b]
}
