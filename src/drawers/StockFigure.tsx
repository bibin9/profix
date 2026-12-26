import { useApp } from '../lib/store'
import { Drawer } from '../components/ui'
import { key } from '../lib/engine'
import { type StockFigure } from '../lib/stockstatus'
import { useStockStatusData } from '../components/StockStatusData'
import { fmtDate, fmtQty } from '../lib/util'
import { t as tx } from '../lib/i18n'

/** BR-89: the documents behind one figure of the Item Stock Status report, in a side panel over the report. Each document
 *  number opens it, for a user who may open that kind of document; others see the number only. */
const TITLE: Record<StockFigure, string> = { committed: 'Committed', backOrder: 'Back order', inTransit: 'In transit', onOrder: 'On order' }
const WHAT: Record<StockFigure, string> = {
  committed: 'Sold on these open sales orders and not yet delivered.',
  backOrder: 'The part of these open sales orders that stock does not cover.',
  inTransit: 'Dispatched to this warehouse on these transfers and not yet received.',
  onOrder: 'Still to come into this warehouse on these purchase orders.',
}
const PARTY: Record<StockFigure, string> = { committed: 'Customer', backOrder: 'Customer', inTransit: 'From', onOrder: 'Supplier' }
const MODULE = { so: 'sales', transfer: 'inventory', po: 'procurement' } as const

export function StockFigureDocs({ sku, wh, figure }: { sku: string; wh: string; figure: StockFigure }) {
  const { idx, openDrawer, can } = useApp()
  const data = useStockStatusData()
  const s = data?.get(key(sku, wh))
  const docs = s?.docs[figure] ?? []
  const it = idx.items.get(sku)
  const total = docs.reduce((a, d) => a + d.qty, 0)
  const withDate = figure === 'backOrder' || figure === 'onOrder'
  return (
    <Drawer title={`${tx(TITLE[figure])}: ${sku}`} subtitle={`${it?.name ?? ''} · ${idx.whs.get(wh)?.name ?? wh}`}>
      <p className="muted">{tx(WHAT[figure])}</p>
      {docs.length ? <table className="dt compact-table" data-testid={`stock-figure-${figure}`}>
        <thead><tr><th>{tx('Document')}</th><th>{tx('Date')}</th><th>{tx(PARTY[figure])}</th>{withDate && <th>{tx('Expected')}</th>}<th className="num">{tx('Quantity')}</th></tr></thead>
        <tbody>{docs.map(d => <tr key={d.kind + d.id}>
          <td>{can(MODULE[d.kind], 'view') ? <button type="button" className="link" data-testid={`stock-figure-doc-${d.no}`} onClick={() => openDrawer({ kind: d.kind, id: d.id })}>{d.no}</button> : <span data-testid={`stock-figure-doc-${d.no}`}>{d.no}</span>}</td>
          <td>{fmtDate(d.date)}</td><td className="wrap">{d.party ?? ''}</td>{withDate && <td>{d.expected ? fmtDate(d.expected) : <span className="muted">—</span>}</td>}
          <td className="num">{fmtQty(d.qty)} {it?.uom}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={withDate ? 4 : 3}><b>{tx('Total')}</b></td><td className="num" data-testid={`stock-figure-total-${figure}`}><b>{fmtQty(total)} {it?.uom}</b></td></tr></tfoot>
      </table> : <p className="muted" data-testid={`stock-figure-none-${figure}`}>{tx(data ? 'Nothing at the moment.' : 'Loading…')}</p>}
    </Drawer>
  )
}
