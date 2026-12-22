import { onDataRefresh } from '../lib/dataRefresh'
import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { openPOLines } from '../lib/onorder'

/**
 * What is coming into a warehouse on open purchase orders, for the lines of a sales document (15 Dec, compared with
 * Business Central's "Qty. on Purch. Order"). Server: GET /api/stock-outlook, one request for all the document's items.
 * Sales gets the quantity and the earliest expected date; roles that may open purchase orders also get the order numbers.
 */
export interface Outlook { coming: number; firstExpected: string | null; orders?: { docNo: string; toCome: number; expected: string | null }[] }

const cache = new Map<string, { at: number; p: Promise<Record<string, Outlook>> }>()
onDataRefresh(() => cache.clear())

export function useStockOutlook(wh: string, skus: string[]): Record<string, Outlook> | undefined {
  const { server, idx, refreshTick } = useApp()
  const want = [...new Set(skus.filter(Boolean))].sort()
  const key = wh && want.length ? `${wh}|${want.join(',')}` : ''
  const [res, setRes] = useState<{ key: string; v: Record<string, Outlook> } | null>(null)
  useEffect(() => {
    if (!key) return
    let live = true
    let hit = cache.get(key)
    if (!hit || Date.now() - hit.at > 30_000) {
      hit = {
        at: Date.now(),
        p: server
          ? api<{ items: Record<string, { coming: string; firstExpected: string | null; orders?: { docNo: string; toCome: string; expected: string | null }[] }> }>('GET', `/stock-outlook?${new URLSearchParams({ wh, skus: want.join(',') })}`)
            .then(r => Object.fromEntries(Object.entries(r.items).map(([s, o]) => [s, { coming: Number(o.coming), firstExpected: o.firstExpected, ...(o.orders ? { orders: o.orders.map(x => ({ docNo: x.docNo, toCome: Number(x.toCome), expected: x.expected })) } : {}) }])))
          : Promise.resolve(Object.fromEntries(want.map(s => { const ls = openPOLines(idx.data, s, wh); return [s, { coming: ls.reduce((a, x) => a + x.toCome, 0), firstExpected: ls.map(x => x.expected).sort()[0] ?? null, orders: ls.map(x => ({ docNo: x.no, toCome: x.toCome, expected: x.expected })) }] }).filter(([, o]) => (o as Outlook).coming > 0))),
      }
      cache.set(key, hit)
      hit.p.catch(() => cache.delete(key))
    }
    hit.p.then(v => { if (live) setRes({ key, v }) }, () => { /* nothing shown when it cannot be read */ })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the question is its key
  }, [key, refreshTick])
  return res && res.key === key ? res.v : undefined
}
