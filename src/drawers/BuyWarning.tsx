import { AlertTriangle, ArrowLeftRight } from 'lucide-react'
import { useApp } from '../lib/store'
import { Btn } from '../components/ui'
import { hasWarning, type BuyCheck } from '../lib/onorder'
import { fmtDate, fmtQty } from '../lib/util'

/**
 * New purchase order: before an item is bought, show the open orders that already bring it (raised by anyone) and the
 * stock other warehouses or branches hold, with a transfer as the alternative. The data comes from useBuyChecks.
 */
const STATUS: Record<string, string> = { 'Awaiting approval': 'awaiting approval', Open: 'open', 'Partially Received': 'partly received' }

/** The warning under one line of the order. */
export function BuyWarning({ check, wh, qty }: { check?: BuyCheck; wh: string; qty: number }) {
  const { idx, openDrawer, can } = useApp()
  if (!check || !hasWarning(check)) return null
  const it = idx.items.get(check.sku)
  const uom = it?.uom ?? ''
  const best = check.elsewhere[0]
  const move = best ? Math.max(1, Math.min(qty || 1, best.spare > 0 ? best.spare : Math.floor(best.available))) : 0
  return (
    <div className="buy-warn" role="note" data-testid={`buy-warn-${check.sku}`}>
      {check.openPOs.length > 0 && <div data-testid={`buy-warn-po-${check.sku}`}>
        <b><AlertTriangle size={14} aria-hidden="true" /> Already on order: {fmtQty(check.openPOs.reduce((s, o) => s + o.toCome, 0))} {uom} still to come</b>
        <ul>{check.openPOs.map(o => <li key={o.poId}>
          {o.canOpen ? <button type="button" className="link" onClick={() => openDrawer({ kind: 'po', id: o.poId })} data-testid={`buy-warn-open-${o.no}`}>{o.no}</button> : <b>{o.no}</b>}
          {' '}· {fmtQty(o.toCome)} {uom} to {o.whName.replace(/ Warehouse$/, '')}{o.branchName ? ` (${o.branchName})` : ''} · {o.supplierName} · {STATUS[o.status] ?? o.status}
          {o.raisedBy ? ` · raised by ${o.raisedBy}` : ''} on {fmtDate(o.date)}{o.expected ? `, expected ${fmtDate(o.expected)}` : ''}</li>)}</ul>
      </div>}
      {check.elsewhere.length > 0 && <div data-testid={`buy-warn-stock-${check.sku}`}>
        <b><AlertTriangle size={14} aria-hidden="true" /> Available in other warehouses</b>
        <ul>{check.elsewhere.slice(0, 4).map(e => <li key={e.wh}>{e.whName.replace(/ Warehouse$/, '')}{e.branchName ? ` (${e.branchName})` : ''}: {fmtQty(e.available)} {uom} available{e.spare > 0 ? `, ${fmtQty(e.spare)} above its reorder level` : ', none above its reorder level'}</li>)}
          {check.elsewhere.length > 4 && <li className="muted">and {check.elsewhere.length - 4} more</li>}</ul>
        {can('inventory', 'create') && wh && <Btn size="sm" icon={<ArrowLeftRight size={14} />} data-testid={`buy-warn-transfer-${check.sku}`}
          onClick={() => openDrawer({ kind: 'transfer-new', preset: { sku: check.sku, toWh: wh, fromWh: best.wh, qty: move, reason: 'Instead of buying: stock is available here' } })}>Transfer {fmtQty(move)} instead</Btn>}
      </div>}
    </div>
  )
}

/** The question asked when the order is issued while any of its items has a warning. */
export function BuyConfirmBody({ checks, skus }: { checks: Record<string, BuyCheck>; skus: string[] }) {
  const { idx } = useApp()
  const warned = [...new Set(skus)].filter(s => hasWarning(checks[s]))
  return (
    <div data-testid="buy-confirm-body">
      <p>Check these items before you buy them:</p>
      <ul>{warned.map(s => { const c = checks[s]; const uom = idx.items.get(s)?.uom ?? ''
        const coming = c.openPOs.reduce((a, o) => a + o.toCome, 0), free = c.elsewhere.reduce((a, e) => a + e.available, 0)
        return <li key={s}><b>{s}</b> {idx.items.get(s)?.name}: {[coming > 0 && `${fmtQty(coming)} ${uom} already on order (${c.openPOs.map(o => o.no).join(', ')})`, free > 0 && `${fmtQty(free)} ${uom} available in ${c.elsewhere.length} other warehouse${c.elsewhere.length === 1 ? '' : 's'}`].filter(Boolean).join('; ')}.</li> })}</ul>
      <p>Do you still want to issue this purchase order?</p>
    </div>
  )
}
