import { createContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ImageElement } from '../model/EditorElement'
import { allowedImageUrl, type ImageUrls } from '../renderer/svg/ImageUrls'

/** What a host gives the editor so that underlays are shown, and new ones put in. */
export interface UnderlayImages {
  /** An address to show (`blob:`, `data:` or one of the page's own), or null where there is none or no leave to see it. */
  resolve(id: string, page?: number): Promise<string | null>
  /** Keeps a chosen file and says what it is found by. Without it no underlay can be put in. */
  add?(file: File): Promise<{ id: string; name: string; width: number; height: number; pages?: number }>
}

/** The addresses the drawing on screen is shown with. */
export const ImageUrlsContext = createContext<ImageUrls | undefined>(undefined)

const keyOf = ({ id, page }: ImageElement['source']) => JSON.stringify([id, page ?? null])

interface Found {
  url: string
  /** The same picture written out, for an SVG that cannot fetch: one shown as an image, saved or printed. */
  data?: string
}

/** The picture behind an address as a `data:` one, or undefined where it cannot be had. */
async function written(url: string): Promise<string | undefined> {
  try {
    const blob = await (await fetch(url)).blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' && allowedImageUrl(reader.result) ? reader.result : undefined)
      reader.onerror = () => resolve(undefined)
      reader.readAsDataURL(blob)
    })
  } catch {
    return undefined
  }
}

/**
 * Asks the host for each underlay once. `shown` gives the address for the screen; `whole` gives one that works inside an
 * SVG that stands on its own, once `needsWhole` has had it made.
 */
export function useUnderlayImages(images: UnderlayImages | null | undefined, sources: readonly ImageElement['source'][], needsWhole: boolean) {
  const [found, setFound] = useState<ReadonlyMap<string, Found>>(new Map())
  const asked = useRef(new Set<string>())
  const written_ = useRef(new Set<string>())
  const host = useRef(images)
  host.current = images
  const given = Boolean(images)
  const wanted = sources.map(keyOf).join('\n')

  useEffect(() => {
    if (!host.current) {
      asked.current.clear()
      written_.current.clear()
      setFound(new Map())
      return
    }
    for (const source of sources) {
      const key = keyOf(source)
      if (asked.current.has(key)) continue
      asked.current.add(key)
      void Promise.resolve()
        .then(() => host.current!.resolve(source.id, source.page))
        .then(
          (url) => {
            if (typeof url === 'string' && allowedImageUrl(url)) setFound((was) => new Map(was).set(key, { url }))
          },
          () => {},
        )
    }
  }, [given, wanted])

  useEffect(() => {
    if (!needsWhole) return
    for (const [key, { url, data }] of found) {
      if (data || /^data:/i.test(url) || written_.current.has(key)) continue
      written_.current.add(key)
      void written(url).then((made) => {
        if (made) setFound((was) => new Map(was).set(key, { url, data: made }))
      })
    }
  }, [needsWhole, found])

  return useMemo(() => {
    const of = (source: ImageElement['source']) => (given ? found.get(keyOf(source)) : undefined)
    const shown: ImageUrls = (source) => of(source)?.url
    const whole: ImageUrls = (source) => of(source)?.data ?? of(source)?.url
    return { shown, whole }
  }, [given, found])
}
