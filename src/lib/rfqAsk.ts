import { useEffect, useState } from 'react'
import { useApp } from './store'
import { rfqsOnServer } from './server'

/* Supplier quotes asked for from other screens (10 Dec): a sales order short of stock and the Low Stock list. */

/** An RFQ to open when the server's Supplier Quotes screen next mounts: set by a link on another screen. */
let pendingRfq: string | null = null
export const focusRfq = (id: string) => { pendingRfq = id }
export const takeFocusRfq = () => { const id = pendingRfq; pendingRfq = null; return id }

/** Whether this user and company can ask suppliers for quotes: the Supplier Quotes screen is on for the company's
 *  edition and industries (Starter has none), and the role may create procurement documents. */
export function useRfqOk() {
  const { can, available, allPagesOf } = useApp()
  return can('procurement', 'create') && available('procurement') && allPagesOf('procurement').some(p => p.id === 'rfqs')
}
interface LinkedRfq { id: string; no: string; status: string; quoted: number; suppliers: number; poNo: string | null; skus: string[]; wh: string }
/** The requests for quotation raised from one sales order, or all of them when soId is left out: read from the server, or the demo books. */
export function useLinkedRfqs(soId?: string, enabled = true): LinkedRfq[] | null {
  const { idx, server, can } = useApp()
  const [srv, setSrv] = useState<LinkedRfq[] | null>(null)
  const ok = enabled && can('procurement', 'view')
  useEffect(() => {
    if (!server || !ok) return
    let live = true
    rfqsOnServer(soId).then(r => { if (live) setSrv(r.rows.map(q => ({ id: q.id, no: q.docNo, status: q.status, quoted: new Set(q.offers.map(o => o.supplierId)).size, suppliers: q.supplierIds.length, poNo: q.poNo, skus: q.lines.map(l => l.sku), wh: q.wh }))) }, () => { if (live) setSrv([]) })
    return () => { live = false }
  }, [server, ok, soId, idx.data])
  if (!ok) return []
  if (server) return srv
  return idx.data.rfqs.filter(r => !soId || r.soId === soId).map(r => ({ id: r.id, no: r.no, status: r.status, quoted: new Set(r.offers.map(o => o.supplierId)).size, suppliers: r.supplierIds.length, poNo: idx.data.pos.find(p => p.id === r.poId)?.no ?? null, skus: r.lines.map(l => l.sku), wh: r.wh }))
}
/** Opens one RFQ: its side panel in the demo; on the server, the Supplier Quotes screen with it open. */
export function useOpenRfq() {
  const { server, openDrawer, navigate, closeAllDrawers } = useApp()
  return (id: string) => { if (!server) { openDrawer({ kind: 'rfq', id }); return } focusRfq(id); closeAllDrawers(); navigate({ module: 'procurement', page: 'rfqs' }) }
}

