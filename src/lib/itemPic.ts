/* The items' pictures on printed documents (client, 31 Dec: "while sending a quote or sales order the item picture is needed").
   The page carries the thumbnail's full address, which the preview, the print and the PDF read with the user's own sign-in; an
   HTML file, which leaves the browser, gets the pictures inside it (embeddedPictures). */
import type { Item } from './types'

/** The picture an item prints with: its own, else its product family's. A sample document's picture is an address already. */
export function itemPic(it: Pick<Item, 'pictureId' | 'familyPictureId'> | undefined): { pic?: string } {
  const id = it?.pictureId ?? it?.familyPictureId
  if (!id) return {}
  if (id.startsWith('data:image/')) return { pic: id }
  const path = `/api/item-pictures/${encodeURIComponent(id)}?size=thumb`
  return { pic: typeof document === 'undefined' ? path : new URL(path, document.baseURI).href }
}
/** The page with its item pictures inside, so the file shows them on any computer. One that cannot be read is left off. */
export async function embeddedPictures(html: string): Promise<string> {
  let out = html
  for (const src of new Set([...html.matchAll(/<img src="([^"]*\/api\/item-pictures\/[^"]+)"/g)].map(m => m[1]))) {
    let inside = ''
    try {
      const r = await fetch(src.replace(/&amp;/g, '&'))
      if (r.ok) { const b = new Uint8Array(await r.arrayBuffer()); let bin = ''; for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192)); inside = `data:${r.headers.get('content-type') ?? 'image/jpeg'};base64,${btoa(bin)}` }
    } catch { /* left off below */ }
    out = out.split(`<img src="${src}" alt="">`).join(inside ? `<img src="${inside}" alt="">` : '')
  }
  return out
}
