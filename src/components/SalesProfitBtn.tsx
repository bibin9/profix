// 30 Dec: the sales profitability report beside the figures it explains. The report is Profitability & Margins (gross profit
// by invoice, item, customer and salesperson), which stays in its one place in the menus: this button only opens it, for the
// dates and the customer or item on screen.
import { Percent } from 'lucide-react'
import { useApp } from '../lib/store'
import { costRestricted } from '../lib/costAccess'
import { today } from '../lib/util'
import { openMisView } from '../reports/mis/catalog'
import { Btn } from './ui'

export interface ProfitWhere { field: 'customerId' | 'salesmanId' | 'sku'; value: string; label: string }

export function SalesProfitBtn({ view = 'invoice', from, to, where = [] }: { view?: 'invoice' | 'item' | 'customer' | 'salesman'; from?: string; to?: string; where?: ProfitWhere[] }) {
  const { idx, can, pagesOf } = useApp()
  // a role that may not see cost has no profit to see, and one without the report has nothing to open
  if (costRestricted(idx.data) || !(can('sales', 'view') || can('finance', 'view')) || !pagesOf('reports').some(p => p.id === 'profitability')) return null
  const p = from || to ? { from: from || '2000-01-01', to: to || today(), preset: 'custom' } : undefined
  return <Btn icon={<Percent size={16} />} onClick={() => openMisView(view, { where, ...(p ? { p } : {}) })} title="Sales less cost of goods sold: gross profit and margin % by invoice, item, customer or salesperson" data-testid="sales-profit">Sales Profitability</Btn>
}
