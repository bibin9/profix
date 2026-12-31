// 30 Dec: the sales profitability report beside the figures it explains. The report is Profitability & Margins (gross profit
// by invoice, item, customer and salesperson), which stays in its one place in the menus: this button only opens it, for the
// dates and the customer or item on screen.
// 31 Dec: in the Report Explorer, which hides a report's own buttons, it stands in the Explorer's bar and opens the report there.
import { createPortal } from 'react-dom'
import { Percent } from 'lucide-react'
import { useApp } from '../lib/store'
import { costRestricted } from '../lib/costAccess'
import { today } from '../lib/util'
import { openMisView } from '../reports/mis/catalog'
import { useExplorerHost } from '../reports/explorer/host'
import { Btn } from './ui'

export interface ProfitWhere { field: 'customerId' | 'salesmanId' | 'sku'; value: string; label: string }
export type ProfitView = 'invoice' | 'item' | 'customer' | 'salesman' | 'brand' | 'category' | 'branch' | 'region'

/** The profitability view that groups as a sales report does; by invoice for any other grouping. */
const VIEW_OF: Record<string, ProfitView> = { item: 'item', sku: 'item', customer: 'customer', salesman: 'salesman', brand: 'brand', category: 'category', branch: 'branch', region: 'region' }
export const profitViewOf = (groupBy?: string): ProfitView => VIEW_OF[groupBy ?? ''] ?? 'invoice'

export function SalesProfitBtn({ view = 'invoice', from, to, where = [] }: { view?: ProfitView; from?: string; to?: string; where?: ProfitWhere[] }) {
  const { idx, can, allPagesOf } = useApp()
  const host = useExplorerHost()
  // a role that may not see cost has no profit to see, and one without the report has nothing to open. A person who only took
  // the report off their own menu can still open it from here.
  if (costRestricted(idx.data) || !(can('sales', 'view') || can('finance', 'view')) || !allPagesOf('reports').some(p => p.id === 'profitability')) return null
  const p = from || to ? { from: from || '2000-01-01', to: to || today(), preset: 'custom' } : undefined
  const patch = { where, ...(p ? { p } : {}) }
  const btn = <Btn icon={<Percent size={16} />} onClick={() => { if (!host?.profit(view, patch)) openMisView(view, patch) }} title="Sales less cost of goods sold: gross profit and margin % by invoice, item, customer or salesperson" data-testid="sales-profit">Sales Profitability</Btn>
  return host ? host.bar && createPortal(btn, host.bar) : btn
}
