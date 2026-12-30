import { useEffect, useState } from 'react'
import { htmlToPdf } from './docPdf'

/** The document's PDF, made once when the popup opens so it is ready the moment Send is pressed (13 Dec). */
export function useDocPdf(html: (() => string) | undefined, title: string, /** how the page becomes a PDF, where it has its own way */ make: (html: string, title: string) => Promise<Uint8Array> = htmlToPdf) {
  // the page is read once, as the popup opens: the document does not change while it is open
  const [page] = useState<string | null>(() => { if (!html) return null; try { return html() } catch { return '' } })
  const [pdf, setPdf] = useState<{ bytes?: Uint8Array; state: 'none' | 'making' | 'ready' | 'failed' }>({ state: page === null ? 'none' : page ? 'making' : 'failed' })
  useEffect(() => {
    if (!page) return
    let live = true
    make(page, title).then(bytes => { if (live) setPdf({ bytes, state: 'ready' }) }, () => { if (live) setPdf({ state: 'failed' }) })
    return () => { live = false }
  }, [page, title]) // eslint-disable-line react-hooks/exhaustive-deps -- made once, like the page
  return pdf
}
