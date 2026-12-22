import { beforeEach, describe, expect, it, vi } from 'vitest'

const heic = vi.hoisted(() => ({ convert: vi.fn() }))
vi.mock('./heic', async (orig) => ({
  ...(await orig<typeof import('./heic')>()),
  convertHeicToJpeg: heic.convert,
}))

import { preparePhotos } from './prepare-photos'

const jpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const heicFile = (name: string) => new File(['h'], name, { type: 'image/heic' })
const converted = (name: string, size = 1) =>
  new File([new Uint8Array(size)], name.replace(/\.heic$/i, '.jpg'), { type: 'image/jpeg' })

beforeEach(() => {
  heic.convert.mockReset()
  heic.convert.mockImplementation(async (f: File) => converted(f.name))
})

describe('preparePhotos', () => {
  it('passes photos that are not HEIC through untouched, without announcing', async () => {
    const announce = vi.fn()
    const files = [jpg('a.jpg'), jpg('b.jpg')]
    expect(await preparePhotos(files, announce)).toEqual({ files, failures: [] })
    expect(heic.convert).not.toHaveBeenCalled()
    expect(announce).not.toHaveBeenCalled()
  })

  it('converts a HEIC photo to a .jpg in place, keeping the order, and announces it', async () => {
    const announce = vi.fn()
    const { files, failures } = await preparePhotos(
      [jpg('a.jpg'), heicFile('IMG_1.heic'), heicFile('IMG_2.HEIC')],
      announce,
    )
    expect(files.map((f) => [f.name, f.type])).toEqual([
      ['a.jpg', 'image/jpeg'],
      ['IMG_1.jpg', 'image/jpeg'],
      ['IMG_2.jpg', 'image/jpeg'],
    ])
    expect(failures).toEqual([])
    expect(announce).toHaveBeenCalledExactlyOnceWith('Converting 2 HEIC photos…')
  })

  it('announces a single photo in the singular', async () => {
    const announce = vi.fn()
    await preparePhotos([heicFile('IMG_1.heic')], announce)
    expect(announce).toHaveBeenCalledWith('Converting 1 HEIC photo…')
  })

  it('converts a HEIC photo found only by its signature', async () => {
    const bytes = new Uint8Array(16)
    new DataView(bytes.buffer).setUint32(0, 16)
    bytes.set([0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63], 4) // ftyp heic
    const { files } = await preparePhotos([new File([bytes], 'IMG_9.jpg')], vi.fn())
    expect(heic.convert).toHaveBeenCalledOnce()
    expect(files).toHaveLength(1)
  })

  it('drops a photo the browser cannot decode with a message, and keeps the rest of the batch', async () => {
    heic.convert.mockRejectedValueOnce(new Error('no decoder'))
    const { files, failures } = await preparePhotos(
      [heicFile('bad.heic'), jpg('a.jpg'), heicFile('good.heic')],
      vi.fn(),
    )
    expect(files.map((f) => f.name)).toEqual(['a.jpg', 'good.jpg'])
    expect(failures).toEqual([
      'bad.heic could not be converted: this browser cannot open HEIC photos. Open it in Photos and export it as JPG, or upload it from Safari.',
    ])
  })

  it('refuses a JPEG over the photo limit with the same message as for a JPEG', async () => {
    heic.convert.mockResolvedValueOnce(converted('big.heic', 13 * 1024 * 1024))
    const { files, failures } = await preparePhotos([heicFile('big.heic')], vi.fn())
    expect(files).toEqual([])
    expect(failures).toEqual([
      'big.jpg is 13 MB; the maximum is 12 MB. Reduce it or choose another file.',
    ])
  })
})
