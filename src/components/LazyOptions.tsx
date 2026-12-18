import { useCallback } from 'react'
import { useApp } from '../lib/store'
import { handLazyList, itemOptions, LAZY_FROM, LAZY_MARK, type ItemFormat, type LazyOption } from '../lib/lazyList'

/** A dropdown's options (lib/lazyList, stream J): drawn as always up to LAZY_FROM of them; a longer list keeps only the chosen
 *  option in the page and hands the whole list to the dropdown search. Put it straight inside the <select>. */
export function LazyOptions({ options, value }: { options: LazyOption[]; value: string }) {
  // the list is handed over again whenever it changes (a new callback is a new ref for React)
  const hand = useCallback((o: HTMLOptionElement | null) => { const s = o?.parentElement; if (s instanceof HTMLSelectElement) handLazyList(s, options) }, [options])
  if (options.length < LAZY_FROM) return <>{options.map(o => <option key={o.value} value={o.value} data-keys={o.keys} data-find={o.find}>{o.label}</option>)}</>
  const cur = value ? options.find(o => o.value === value) : undefined
  return <>
    <option ref={hand} value={LAZY_MARK} hidden disabled>…</option>
    {cur && <option key={cur.value} value={cur.value} data-lazy-cur="">{cur.label}</option>}
  </>
}
/** Item options in one of the dropdowns' forms (see itemOptions). */
export function ItemOptions({ items, value, format }: { items: readonly { sku: string; name: string }[]; value: string; format?: ItemFormat }) {
  // 18 Dec: found by brand, category and attributes too (lib/itemFind)
  const { idx } = useApp()
  return <LazyOptions options={itemOptions(items, format, idx.data.catalogue?.nodes)} value={value} />
}
