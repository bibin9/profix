import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { stockStatus, type FigureDoc, type StockStatus } from '../lib/stockstatus'

/**
 * BR-89: the Item Stock Status figures. In the demo they are worked out from the books in the browser. On the server they
 * come from GET /api/stock-status, one query for the user's branches, so a role that cannot open sales orders (the
 * warehouse) still sees what they commit and back-order, as on the Back Orders screen. Read again whenever the books change.
 * undefined while the server's answer is on its way.
 */
type SDoc = { kind: FigureDoc['kind']; id: string; no: string; date: string; qty: string; party: string | null; expected: string | null }
type SRow = { sku: string; wh: string; onHand: string; ahead?: string; committed: string; available: string; backOrder: string; inTransit: string; onOrder: string; docs: Record<keyof StockStatus['docs'], SDoc[]> }
const doc = (d: SDoc): FigureDoc => ({ kind: d.kind, id: d.id, no: d.no, date: d.date, qty: Number(d.qty), ...(d.party ? { party: d.party } : {}), ...(d.expected ? { expected: d.expected } : {}) })
const fromServer = (r: SRow): StockStatus => ({ sku: r.sku, wh: r.wh, onHand: Number(r.onHand), ahead: Number(r.ahead ?? 0), committed: Number(r.committed), available: Number(r.available), backOrder: Number(r.backOrder), inTransit: Number(r.inTransit), onOrder: Number(r.onOrder),
  docs: { committed: r.docs.committed.map(doc), backOrder: r.docs.backOrder.map(doc), inTransit: r.docs.inTransit.map(doc), onOrder: r.docs.onOrder.map(doc) } })

export function useStockStatusData(on = true, /** only this item, on an item's own page */ sku?: string): Map<string, StockStatus> | undefined {
  const { server, idx } = useApp()
  const local = useMemo(() => (!server && on ? stockStatus(idx) : undefined), [server, on, idx])
  const [res, setRes] = useState<{ idx: unknown; v: Map<string, StockStatus> } | null>(null)
  useEffect(() => {
    if (!server || !on) return
    let live = true
    api<{ rows: SRow[] }>('GET', `/stock-status${sku ? `?sku=${encodeURIComponent(sku)}` : ''}`).then(r => { if (live) setRes({ idx, v: new Map(r.rows.map(x => [`${x.sku}|${x.wh}`, fromServer(x)])) }) }, () => { if (live) setRes({ idx, v: new Map() }) })
    return () => { live = false }
  }, [server, on, idx, sku])
  if (!server) return local
  // the last answer stays shown while a newer one is read, so the table does not blank out after each save
  return res?.v
}
