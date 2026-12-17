/** The URL of a derivative without EXIF: the type keeps an original from being passed by mistake. */
export type ThumbUrl = string & { readonly __brand: 'ThumbUrl' }

/** Only where a derivative is made or signed (the thumbnail service, the dev page). */
export const asThumbUrl = (url: string) => url as ThumbUrl
