import type { ImageElement } from '../../model/EditorElement'

/** The address of an underlay's picture, or nothing where it cannot be shown. */
export type ImageUrls = (source: ImageElement['source']) => string | null | undefined

/**
 * Whether an address may be drawn: a `blob:` address, a `data:` picture other than SVG, or one of the page's own origin.
 * A drawing never makes the editor fetch from anywhere else, whatever the host answers with.
 */
export function allowedImageUrl(url: string): boolean {
  if (/^blob:/i.test(url)) return true
  if (/^data:/i.test(url)) return /^data:image\/(?!svg)[a-z0-9.+-]+[;,]/i.test(url)
  const page = globalThis.location
  if (!page || !/^https?:$/.test(page.protocol)) return false
  try {
    return new URL(url, page.href).origin === page.origin
  } catch {
    return false
  }
}
