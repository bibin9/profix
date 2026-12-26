/* The main colour of a company's logo (26 Dec: "what will we do for another company with a different logo?"): offered for that
   company's documents when the logo is chosen, so the headings, tables and totals go with it. */

/** The colour that covers most of the picture, leaving out what is clear, white, grey or black; none when that is all there
 *  is, or when the colour is too pale to print a heading in. px: red, green, blue, alpha for every point. */
export function mainColour(px: ArrayLike<number>): string | undefined {
  const bins = new Map<number, [number, number, number, number]>()
  for (let i = 0; i + 3 < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2], hi = Math.max(r, g, b), lo = Math.min(r, g, b)
    if (px[i + 3] < 200 || hi - lo < 40 || hi - lo < hi * 0.25) continue
    const k = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5, x = bins.get(k) ?? [0, 0, 0, 0]
    x[0] += r; x[1] += g; x[2] += b; x[3]++; bins.set(k, x)
  }
  const top = [...bins.values()].sort((a, b) => b[3] - a[3]).find(([r, g, b, n]) => (0.299 * r + 0.587 * g + 0.114 * b) / n < 150)
  return top && '#' + top.slice(0, 3).map(v => Math.round(v / top[3]).toString(16).padStart(2, '0')).join('')
}

/** The same, for a picture chosen in the browser. */
export async function logoColour(src: string): Promise<string | undefined> {
  try {
    const img = new Image(); img.src = src; await img.decode()
    const w = 160, h = Math.max(1, Math.min(320, Math.round(w * (img.naturalHeight || w) / (img.naturalWidth || w))))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d'); if (!g) return undefined
    g.drawImage(img, 0, 0, w, h)
    return mainColour(g.getImageData(0, 0, w, h).data)
  } catch { return undefined }
}
