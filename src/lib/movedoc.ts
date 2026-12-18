import type { Data, Movement } from './types'
import type { DrawerSpec } from './store'

/**
 * UAT 18 Dec: the document behind a stock movement, for every list that opens one (item Transactions, the item's
 * activity tab, Stock movements, the report builder).
 *
 * On the server a movement keeps the document that really moved the stock (`src`): a goods receipt (GRN), a delivery
 * note (DN), a supplier bill (BILL), a credit note (CN) and so on, with that document's own id. The screens group them
 * under the order types (a GRN as PO, a DN as SO), so opening the order with the receipt's id found nothing
 * ("Purchase order not found" from GRN-2026-00023). This opens the receipt, delivery note, bill or return itself.
 *
 * Returns null for a movement the browser-only demo posted (no `src`): each list keeps its own rule for those.
 */
export function serverMoveDoc(d: Data, m: Pick<Movement, 'docId' | 'sku' | 'src'>): DrawerSpec | null {
  if (!m.src) return null
  const id = m.docId
  const item: DrawerSpec = { kind: 'item', sku: m.sku }
  switch (m.src) {
    case 'GRN': {
      if (d.grns?.some(g => g.id === id)) return { kind: 'grn', id }
      // a role that does not load the receipts list still reaches the order the goods came in on
      const po = d.pos.find(p => p.grns?.some(g => g.id === id))
      return po ? { kind: 'po', id: po.id } : item
    }
    case 'DN': {
      const so = d.salesOrders.find(s => s.serverDeliveries?.some(x => x.event.id === id))
      if (so) return { kind: 'so', id: so.id }
      const inv = d.invoices.find(i => i.issueDocs?.includes(id))
      return inv ? { kind: 'invoice', id: inv.id } : item
    }
    case 'BILL': return d.bills.some(b => b.id === id) ? { kind: 'bill', id } : item
    case 'CN': return (d.salesReturns ?? []).some(r => r.id === id) ? { kind: 'srn', id } : item
    case 'PRN': return d.purchaseReturns.some(r => r.id === id) ? { kind: 'prn', id } : item
    case 'TRF': return d.transfers.some(t => t.id === id) ? { kind: 'transfer', id } : item
    case 'OPN': return { kind: 'opening', id }
    case 'PO': return d.pos.some(p => p.id === id) ? { kind: 'po', id } : item
    case 'SO': return d.salesOrders.some(s => s.id === id) ? { kind: 'so', id } : item
    case 'INV': return d.invoices.some(i => i.id === id) ? { kind: 'invoice', id } : item
    default: return (d.stockEntries ?? []).some(e => e.id === id) ? { kind: 'ste', id } : item
  }
}
