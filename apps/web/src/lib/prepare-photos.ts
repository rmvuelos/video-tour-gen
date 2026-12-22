import { convertHeicToJpeg, isHeicFile } from './heic'
import { heicUnsupportedMessage, rejectionMessage, validateFile } from './upload-rules'

/** The files to upload (HEIC ones already JPEG) and one message per photo that was dropped. */
export type Prepared = { files: File[]; failures: string[] }

/**
 * Turns the HEIC photos of a batch into JPEG, one at a time (a decoded photo is tens of MB).
 * A photo the browser cannot decode, or whose JPEG is over the limits, is reported in `failures`
 * and the rest of the batch goes on.
 */
export async function preparePhotos(
  files: File[],
  announce: (text: string) => void,
): Promise<Prepared> {
  const isHeic = await Promise.all(files.map(isHeicFile))
  const count = isHeic.filter(Boolean).length
  if (count > 0) announce(`Converting ${count} HEIC photo${count === 1 ? '' : 's'}…`)
  const prepared: Prepared = { files: [], failures: [] }
  for (const [i, file] of files.entries()) {
    if (!isHeic[i]) {
      prepared.files.push(file)
      continue
    }
    try {
      const jpeg = await convertHeicToJpeg(file)
      const why = validateFile(jpeg, 'photo')
      if (why) prepared.failures.push(rejectionMessage(jpeg, 'photo', why))
      else prepared.files.push(jpeg)
    } catch {
      prepared.failures.push(heicUnsupportedMessage(file.name))
    }
  }
  return prepared
}
