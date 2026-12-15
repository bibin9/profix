/** BRD v1.3, BR-79: what a supporting document is (optional), the four the client named. Stored as a code. */
export type AttachKind = 'credit_terms' | 'trade_licence' | 'lpo' | 'other'
export const ATTACH_KINDS: [AttachKind, string][] = [['credit_terms', 'Credit terms form'], ['trade_licence', 'Trade licence'], ['lpo', 'LPO'], ['other', 'Other']]
export const kindName = (k: AttachKind | null | undefined) => ATTACH_KINDS.find(x => x[0] === k)?.[1] ?? ''

/** The file's type in plain words, from what the server found it to be (or, before upload, from its name). */
export function fileTypeName(mimeOrName: string): string {
  const s = mimeOrName.toLowerCase()
  if (s.includes('pdf')) return 'PDF'
  if (s.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/.test(s)) return 'Picture'
  if (s.includes('sheet') || s.includes('excel') || /\.xlsx?$/.test(s)) return 'Excel'
  if (s.includes('word') || /\.docx?$/.test(s)) return 'Word'
  if (s.includes('csv')) return 'CSV'
  return 'Text'
}
