import { AlertTriangle, ArrowLeftRight, Truck, Warehouse } from 'lucide-react'
import { useApp } from '../lib/store'
import { Btn } from '../components/ui'
import { LineFlag } from '../components/LineFlag'
import { t as tx } from '../lib/i18n'
import { hasWarning, type BuyCheck } from '../lib/onorder'
import { fmtDate, fmtQty } from '../lib/util'

/**
 * New purchase order: before an item is bought, show the open orders that already bring it (raised by anyone) and the
 * stock other warehouses or branches hold, with a transfer as the alternative. The data comes from useBuyChecks.
 */
const STATUS: Record<string, string> = { 'Awaiting approval': 'awaiting approval', Open: 'pending receipt', 'Partially Received': 'partly received' }

/** The warnings of one line of the order. BRD v1.2, BR-49: a compact flag each ("On order", "In other stores") on the line's
 *  own row; the full detail (every open order with its links, the stock elsewhere and Transfer instead) opens over the line
 *  on hover, focus or tap. They stay warnings: the order can still be issued, after the question in BuyConfirmBody. */
export function BuyWarning({ check, wh, qty }: { check?: BuyCheck; wh: string; qty: number }) {
  const { idx, openDrawer, can } = useApp()
  if (!check || !hasWarning(check)) return null
  const it = idx.items.get(check.sku)
  const uom = it?.uom ?? ''
  const best = check.elsewhere[0]
  const move = best ? Math.max(1, Math.min(qty || 1, best.spare > 0 ? best.spare : Math.floor(best.available))) : 0
  const coming = check.openPOs.reduce((s, o) => s + o.toCome, 0)
  return (
    <span className="buy-flags" role="note" data-testid={`buy-warn-${check.sku}`}>
      {check.openPOs.length > 0 && <LineFlag tone="warn" icon={<Truck size={12} aria-hidden />} label={<>{tx('On order')} {fmtQty(coming)}</>} testid={`buy-flag-po-${check.sku}`}>
        <span className="buy-warn" data-testid={`buy-warn-po-${check.sku}`}>
          <b><AlertTriangle size={14} aria-hidden="true" /> Already on order: {fmtQty(coming)} {uom} still to come</b>
          <ul>{check.openPOs.map(o => <li key={o.poId}>
            {o.canOpen ? <button type="button" className="link" onClick={() => openDrawer({ kind: 'po', id: o.poId, keep: true })} data-testid={`buy-warn-open-${o.no}`}>{o.no}</button> : <b>{o.no}</b>}
            {' '}· {fmtQty(o.toCome)} {uom} to {o.whName.replace(/ Warehouse$/, '')}{o.branchName ? ` (${o.branchName})` : ''} · {o.supplierName} · {STATUS[o.status] ?? o.status}
            {o.raisedBy ? ` · raised by ${o.raisedBy}` : ''} on {fmtDate(o.date)}{o.expected ? `, expected ${fmtDate(o.expected)}` : ''}</li>)}</ul>
        </span>
      </LineFlag>}
      {check.elsewhere.length > 0 && <LineFlag tone="warn" icon={<Warehouse size={12} aria-hidden />} label={tx('In other stores')} testid={`buy-flag-stock-${check.sku}`}>
        <span className="buy-warn" data-testid={`buy-warn-stock-${check.sku}`}>
          <b><AlertTriangle size={14} aria-hidden="true" /> Available in other warehouses</b>
          <ul>{check.elsewhere.slice(0, 4).map(e => <li key={e.wh}>{e.whName.replace(/ Warehouse$/, '')}{e.branchName ? ` (${e.branchName})` : ''}: {fmtQty(e.available)} {uom} available{e.spare > 0 ? `, ${fmtQty(e.spare)} above its reorder level` : ', none above its reorder level'}</li>)}
            {check.elsewhere.length > 4 && <li className="muted">and {check.elsewhere.length - 4} more</li>}</ul>
          {can('inventory', 'create') && wh && <Btn size="sm" icon={<ArrowLeftRight size={14} />} data-testid={`buy-warn-transfer-${check.sku}`}
            onClick={() => openDrawer({ kind: 'transfer-new', preset: { sku: check.sku, toWh: wh, fromWh: best.wh, qty: move, reason: 'Instead of buying: stock is available here' }, keep: true })}>Transfer {fmtQty(move)} instead</Btn>}
        </span>
      </LineFlag>}
    </span>
  )
}

/** The question asked when the order is issued while any of its items has a warning. */
export function BuyConfirmBody({ checks, skus, change }: { checks: Record<string, BuyCheck>; skus: string[]; change?: boolean }) {
  const { idx } = useApp()
  const warned = [...new Set(skus)].filter(s => hasWarning(checks[s]))
  return (
    <div data-testid="buy-confirm-body">
      <p>Check these items before you buy them:</p>
      <ul>{warned.map(s => { const c = checks[s]; const uom = idx.items.get(s)?.uom ?? ''
        const coming = c.openPOs.reduce((a, o) => a + o.toCome, 0), free = c.elsewhere.reduce((a, e) => a + e.available, 0)
        return <li key={s}><b>{s}</b> {idx.items.get(s)?.name}: {[coming > 0 && `${fmtQty(coming)} ${uom} already on order (${c.openPOs.map(o => o.no).join(', ')})`, free > 0 && `${fmtQty(free)} ${uom} available in ${c.elsewhere.length} other warehouse${c.elsewhere.length === 1 ? '' : 's'}`].filter(Boolean).join('; ')}.</li> })}</ul>
      <p>{change ? tx('Do you still want to save the changes to this purchase order?') : 'Do you still want to issue this purchase order?'}</p>
    </div>
  )
}
