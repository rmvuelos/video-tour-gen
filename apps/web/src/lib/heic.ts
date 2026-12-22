// HEIC/HEIF photos (iPhone, Windows without a MIME type) are turned into JPEG in the browser,
// with the browser's own decoder only: the photo never leaves the device in its original format.

const BRAND_LENGTH = 4
const FTYP_READ_BYTES = 256
const JPEG_QUALITY = 0.9
// Major or compatible brands of HEIC/HEIF files. AVIF also lists `mif1`, so it is excluded first.
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'])
const AVIF_BRANDS = new Set(['avif', 'avis'])

type Named = { name: string; type: string }

/** By MIME type or extension: the cheap check, enough for the Dropzone (it is synchronous). */
export const looksHeic = ({ name, type }: Named) =>
  /^image\/hei[cf]/i.test(type) || /\.hei[cf]$/i.test(name)

function brandsOf(bytes: Uint8Array): string[] {
  const ascii = (at: number) => String.fromCharCode(...bytes.subarray(at, at + BRAND_LENGTH))
  if (bytes.length < 12 || ascii(4) !== 'ftyp') return []
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
  const end = Math.min(size, bytes.length)
  // Bytes 8..12 are the major brand, 12..16 the minor version, then the compatible brands.
  const brands = [ascii(8)]
  for (let at = 16; at + BRAND_LENGTH <= end; at += BRAND_LENGTH) brands.push(ascii(at))
  return brands
}

/** By MIME type, extension or, failing both, the `ftyp` signature in the first bytes. */
export async function isHeicFile(file: File): Promise<boolean> {
  if (looksHeic(file)) return true
  try {
    const head = new Uint8Array(await file.slice(0, FTYP_READ_BYTES).arrayBuffer())
    const brands = brandsOf(head)
    return !brands.some((b) => AVIF_BRANDS.has(b)) && brands.some((b) => HEIC_BRANDS.has(b))
  } catch {
    return false
  }
}

function paint(canvas: HTMLCanvasElement, image: CanvasImageSource, width: number, height: number) {
  if (!width || !height) throw new Error('empty image')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no canvas context')
  context.drawImage(image, 0, 0)
}

/** Draws the photo upright on a canvas: createImageBitmap first, an <img> if that fails. */
async function decode(file: File): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    try {
      paint(canvas, bitmap, bitmap.width, bitmap.height)
    } finally {
      bitmap.close()
    }
    return canvas
  } catch {
    // Not supported or not decodable that way: <img> applies the EXIF orientation itself.
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    paint(canvas, img, img.naturalWidth, img.naturalHeight)
    return canvas
  } catch {
    throw new Error('this browser cannot decode the file')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * HEIC/HEIF to JPEG with the browser's decoder; throws when it cannot (Chrome and Edge do not
 * read HEIC, Safari does). A canvas holds pixels only, so the JPEG from `toBlob` has no EXIF and
 * no GPS: the location of the photo is gone before the upload (checked in e2e/upload.spec.ts).
 */
export async function convertHeicToJpeg(file: File): Promise<File> {
  const canvas = await decode(file)
  const blob = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, 'image/jpeg', JPEG_QUALITY),
  )
  // A browser that cannot encode JPEG answers with a PNG.
  if (blob?.type !== 'image/jpeg') throw new Error('could not export a JPEG')
  const name = `${file.name.replace(/\.[^./\\]*$/, '')}.jpg`
  return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified })
}
