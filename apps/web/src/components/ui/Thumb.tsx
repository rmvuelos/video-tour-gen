import { useState } from 'react'
import file from '../../assets/icons/file.svg'
import { Icon } from './Icon'

/**
 * Fixed-size thumbnail tile. The image is decoration (what it stands for always sits next to it as text: a file name, a room);
 * without a URL, or when it fails to load (a signed URL may have expired), the file icon shows.
 * A new URL is tried again. `contain` shows the whole image: a floor plan cropped to its centre
 * is unreadable.
 */
export function Thumb({
  src,
  onError,
  contain = false,
}: {
  src?: string | undefined
  onError?: (() => void) | undefined
  contain?: boolean
}) {
  const [failed, setFailed] = useState<string>()
  const shown = src && failed !== src ? src : undefined
  return (
    <span className="inline-flex size-thumb shrink-0 items-center justify-center overflow-hidden rounded-control bg-tile text-fg-accent">
      {shown ? (
        <img
          src={shown}
          alt=""
          loading="lazy"
          decoding="async"
          className={`size-full ${contain ? 'object-contain' : 'object-cover'}`}
          onError={() => {
            setFailed(shown)
            onError?.()
          }}
        />
      ) : (
        <Icon src={file} />
      )}
    </span>
  )
}
