/**
 * A long settings page's small index (round 8: Company Profile is a long scroll of sections with no way to jump). The
 * entries are the page's own section headings, in page order, once each; an empty heading is left out.
 */
export interface IndexEntry { key: string; label: string; at: number }
export function sectionIndex(titles: readonly (string | null | undefined)[]): IndexEntry[] {
  const seen = new Set<string>(), out: IndexEntry[] = []
  titles.forEach((raw, at) => {
    const label = (raw ?? '').replace(/\s+/g, ' ').trim()
    if (!label || seen.has(label)) return
    seen.add(label); out.push({ key: `s${at}`, label, at })
  })
  return out
}
/** The headings an index lists: each card's title in the page's grid, then a Danger zone section below it. */
export const INDEX_HEADINGS = '.settings-grid > section.card > .card-head h3, .settings > .danger-section > h3'
