import { afterEach, describe, expect, it, vi } from 'vitest'
import { convertHeicToJpeg, isHeicFile, looksHeic } from './heic'

/** A file whose first bytes are an ISO-BMFF `ftyp` box with these brands. */
function ftyp(major: string, compatible: string[] = [], name = 'IMG_1.bin', type = '') {
  const size = 16 + compatible.length * 4
  const bytes = new Uint8Array(size)
  new DataView(bytes.buffer).setUint32(0, size)
  const text = (at: number, s: string) =>
    bytes.set(
      Array.from(s, (c) => c.charCodeAt(0)),
      at,
    )
  text(4, 'ftyp')
  text(8, major)
  compatible.forEach((brand, i) => text(16 + i * 4, brand))
  return new File([bytes], name, { type })
}

describe('looksHeic', () => {
  it('detects HEIC and HEIF by MIME type', () => {
    expect(looksHeic({ name: 'a.bin', type: 'image/heic' })).toBe(true)
    expect(looksHeic({ name: 'a.bin', type: 'image/heif' })).toBe(true)
    expect(looksHeic({ name: 'a.bin', type: 'image/heic-sequence' })).toBe(true)
  })

  it('detects them by extension when Windows gives no MIME type', () => {
    expect(looksHeic({ name: 'IMG_2.HEIC', type: '' })).toBe(true)
    expect(looksHeic({ name: 'IMG_2.heif', type: '' })).toBe(true)
  })

  it('does not take other images, or names that only mention heic, for HEIC', () => {
    expect(looksHeic({ name: 'a.jpg', type: 'image/jpeg' })).toBe(false)
    expect(looksHeic({ name: 'heic.png', type: 'image/png' })).toBe(false)
    expect(looksHeic({ name: 'a.heic.jpg', type: '' })).toBe(false)
  })
})

describe('isHeicFile', () => {
  it.each(['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'])(
    'detects the %s major brand by signature, whatever the name and type',
    async (brand) => {
      expect(await isHeicFile(ftyp(brand, [], 'photo.jpg', 'image/jpeg'))).toBe(true)
    },
  )

  it('detects a HEIC brand listed as compatible', async () => {
    expect(await isHeicFile(ftyp('mif1', ['miaf', 'heic']))).toBe(true)
  })

  it('answers from the name or type without reading the file', async () => {
    expect(await isHeicFile(new File(['x'], 'a.heic', { type: 'image/heic' }))).toBe(true)
  })

  it('does not take AVIF, which shares the mif1 brand, for HEIC', async () => {
    expect(await isHeicFile(ftyp('avif', ['mif1', 'miaf']))).toBe(false)
    expect(await isHeicFile(ftyp('avis', ['msf1']))).toBe(false)
  })

  it('does not take other ftyp files, JPEG, empty or short files for HEIC', async () => {
    expect(await isHeicFile(ftyp('isom', ['mp42']))).toBe(false)
    expect(await isHeicFile(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'a.jpg'))).toBe(
      false,
    )
    expect(await isHeicFile(new File([], 'empty.jpg', { type: 'image/jpeg' }))).toBe(false)
  })
})

describe('convertHeicToJpeg', () => {
  const heic = () => new File(['heic bytes'], 'IMG_0042.HEIC', { type: 'image/heic' })
  const jpegBlob = new Blob(['jpeg bytes'], { type: 'image/jpeg' })
  const ctx = { drawImage: vi.fn() }

  function stubCanvas(blob: Blob | null = jpegBlob) {
    const toBlob = vi.fn((done: BlobCallback) => done(blob))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(toBlob)
    return toBlob
  }
  const bitmap = (width = 400, height = 300) => ({ width, height, close: vi.fn() })

  const urlApi = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  afterEach(() => {
    URL.createObjectURL = urlApi.create
    URL.revokeObjectURL = urlApi.revoke
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    ctx.drawImage.mockReset()
  })

  it('decodes with createImageBitmap, honouring the orientation, and exports a .jpg', async () => {
    const decoded = bitmap(300, 400)
    const create = vi.fn().mockResolvedValue(decoded)
    vi.stubGlobal('createImageBitmap', create)
    const toBlob = stubCanvas()
    const source = heic()

    const jpeg = await convertHeicToJpeg(source)

    expect(create).toHaveBeenCalledWith(source, { imageOrientation: 'from-image' })
    expect(ctx.drawImage).toHaveBeenCalledWith(decoded, 0, 0)
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.9)
    expect(decoded.close).toHaveBeenCalled()
    expect(jpeg).toBeInstanceOf(File)
    expect(jpeg.name).toBe('IMG_0042.jpg')
    expect(jpeg.type).toBe('image/jpeg')
    expect(await jpeg.text()).toBe('jpeg bytes')
  })

  it('falls back to an <img> with an object URL when createImageBitmap fails', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('no heic')))
    const img = {
      decode: vi.fn().mockResolvedValue(undefined),
      naturalWidth: 200,
      naturalHeight: 100,
    }
    vi.stubGlobal(
      'Image',
      vi.fn(function () {
        return img
      }),
    )
    const create = vi.fn(() => 'blob:heic')
    const revoke = vi.fn()
    URL.createObjectURL = create
    URL.revokeObjectURL = revoke
    stubCanvas()

    const jpeg = await convertHeicToJpeg(heic())

    expect(img).toMatchObject({ src: 'blob:heic' })
    expect(ctx.drawImage).toHaveBeenCalledWith(img, 0, 0)
    expect(revoke).toHaveBeenCalledWith('blob:heic')
    expect(jpeg.name).toBe('IMG_0042.jpg')
  })

  it('names a file without extension too', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap()))
    stubCanvas()
    const jpeg = await convertHeicToJpeg(new File(['x'], 'IMG_7', { type: 'image/heif' }))
    expect(jpeg.name).toBe('IMG_7.jpg')
  })

  it('fails when neither decoder can read the file', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('no heic')))
    vi.stubGlobal(
      'Image',
      vi.fn(function () {
        return { decode: vi.fn().mockRejectedValue(new Error('x')) }
      }),
    )
    URL.createObjectURL = () => 'blob:x'
    URL.revokeObjectURL = vi.fn()
    stubCanvas()
    await expect(convertHeicToJpeg(heic())).rejects.toThrow('cannot decode')
  })

  it('fails when the canvas cannot export a JPEG', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap()))
    stubCanvas(null)
    await expect(convertHeicToJpeg(heic())).rejects.toThrow()
    stubCanvas(new Blob(['png'], { type: 'image/png' }))
    await expect(convertHeicToJpeg(heic())).rejects.toThrow()
  })
})
