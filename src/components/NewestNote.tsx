import { useApp } from '../lib/store'
import { tf } from '../lib/i18n'
import type { NewestList } from '../lib/types'

/** The most documents the server sends for one of these lists. */
const LIST_LIMIT = 500
/** Said above a list that holds only its newest documents, so nobody takes it for all of them (performance test, 24 Dec). */
export function NewestNote({ list, held }: { list: NewestList; held: number }) {
  const all = useApp().idx.data.listTotals?.[list] ?? 0
  // (a few stock adjustments are not stock entries, so a short list may hold fewer than the total)
  return all > LIST_LIMIT && all > held ? <p className="small muted" data-testid="newest-note">{tf('This list shows the newest {n} of {all}. Use the search at the top of the page to find older ones.', { n: Math.min(held, LIST_LIMIT).toLocaleString('en-US'), all: all.toLocaleString('en-US') })}</p> : null
}
