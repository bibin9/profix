/* The sales reports a trader's old ERP lists on one screen (Vertics' "Sale Reports"), as specs for
   the report builder. Each runs Detailed (every line under its group) or Summary (group totals),
   between two dates, with the screen's filters added as conditions. */
import type { BuilderSpec, Cond } from '../lib/types'
import type { Layout } from './grouped/groupRows'

export type SalesReportArea = 'Sales' | 'Targets, areas and customers' | 'Profit and analysis' | 'Month wise'
export interface SalesReportDef { id: string; name: string; area: SalesReportArea; what: string; spec: Omit<BuilderSpec, 'id' | 'name'>; /** No Detailed/Summary choice. */ fixed?: boolean; /** 1 Jan: shown grouped, with its amounts side by side (reports/grouped); this is how it opens */ grouped?: Layout; /** opens on every year in the books */ allYears?: boolean }

const LINES = ['invoice', 'date', 'transactionCode', 'transactionMode', 'customer', 'salesman', 'sku', 'item', 'unit', 'qty', 'rate', 'discount', 'amount', 'vat', 'totalWithVat']
const S = (o: Partial<BuilderSpec> & { conds?: Cond[] }, columns = LINES): Omit<BuilderSpec, 'id' | 'name'> =>
  ({ source: 'sales-items', columns, conds: [], groupBy: '', chart: 'none', sort: { key: 'date', dir: 'asc' }, ...o })
const by = (groupBy: string, thenBy: string[] = [], conds: Cond[] = []) => S({ groupBy, thenBy, conds })
const mode = (m: string, code: 'POS' | 'SI') => [{ field: 'transactionMode', op: m === 'card' ? 'contains' : '=', value: m === 'card' ? 'card' : m } as Cond, { field: 'transactionCode', op: '=', value: code } as Cond]
const MW = (pivotBy: string, measure = 'amount', trend = false) => S({ pivot: { by: pivotBy, measure, trend } }, ['customer', 'item', 'qty', 'amount'])

export const SALES_REPORTS: SalesReportDef[] = [
  { id: 'all', name: 'Sales Report All Type', area: 'Sales', what: 'Every sale, POS and direct, by invoice.', spec: by('invoice') },
  { id: 'cash-pos', name: 'Cash Sales (POS)', area: 'Sales', what: 'Till sales paid in cash.', spec: by('invoice', [], mode('Cash', 'POS')) },
  { id: 'cash-direct', name: 'Cash Sales (Direct)', area: 'Sales', what: 'Invoices settled in cash on the day.', spec: by('invoice', [], mode('Cash', 'SI')) },
  { id: 'card-pos', name: 'Credit Card Sales (POS)', area: 'Sales', what: 'Till sales paid by card.', spec: by('invoice', [], mode('card', 'POS')) },
  { id: 'card-direct', name: 'Credit Card Sales (Direct)', area: 'Sales', what: 'Invoices paid by card on the day.', spec: by('invoice', [], mode('card', 'SI')) },
  { id: 'credit-pos', name: 'Credit Sales (POS)', area: 'Sales', what: 'Till sales put on the customer account.', spec: by('invoice', [], mode('Credit', 'POS')) },
  { id: 'credit-direct', name: 'Credit Sales (Direct)', area: 'Sales', what: 'Invoices on credit terms.', spec: by('invoice', [], mode('Credit', 'SI')) },
  { id: 'customer', name: 'Customer Wise', area: 'Sales', what: 'Sales per customer.', spec: by('customer'), grouped: { by: 'party', then: '', split: '', show: 'line' } },
  { id: 'customer-summary', name: 'Sales by Customer Summary', area: 'Sales', what: 'Each customer with their type, department and country, and the net sales of every year side by side.', spec: by('customer', ['year']), grouped: { by: 'party', then: '', split: 'year', show: 'sum' }, allYears: true },
  { id: 'mode', name: 'By Transaction Mode', area: 'Sales', what: 'Cash, card and credit sales.', spec: by('transactionMode') },
  { id: 'invoice-date', name: 'By Invoice Date', area: 'Sales', what: 'Sales per day.', spec: by('date') },
  { id: 'week', name: 'By Week', area: 'Sales', what: 'Sales per week, Monday to Sunday.', spec: by('week') },
  { id: 'year', name: 'By Year', area: 'Sales', what: 'Sales per year. Clear the From date to see earlier years.', spec: by('year') },
  { id: 'salesman', name: 'Salesman Wise', area: 'Sales', what: 'Sales per salesman.', spec: by('salesman'), grouped: { by: 'person', then: 'party', split: 'quarter', show: 'line' } },
  { id: 'category', name: 'Category Wise', area: 'Sales', what: 'Sales per item category.', spec: by('category') },
  { id: 'salesman-item', name: 'Salesman + Item Wise', area: 'Sales', what: 'Each salesman\'s sales by item.', spec: by('salesman', ['item']) },
  { id: 'salesman-date', name: 'Salesman + Date Wise', area: 'Sales', what: 'What each salesman sold day by day.', spec: by('salesman', ['date']) },
  { id: 'department', name: 'Department Wise', area: 'Sales', what: 'Sales per department.', spec: by('department') },
  { id: 'item', name: 'Item Wise', area: 'Sales', what: 'Quantity and value per item.', spec: by('item'), grouped: { by: 'category', then: 'item', split: 'branch', show: 'line' } },
  { id: 'brand', name: 'Brand Wise', area: 'Sales', what: 'Sales per brand.', spec: by('brand') },
  { id: 'group', name: 'Group Wise', area: 'Sales', what: 'Sales per stock group.', spec: by('group') },
  { id: 'customer-item', name: 'Customer + Item Wise', area: 'Sales', what: 'What each customer bought.', spec: by('customer', ['item']) },
  { id: 'item-date', name: 'Item Wise Sales with Date', area: 'Sales', what: 'Each item\'s sales day by day.', spec: by('item', ['date']) },
  { id: 'trend', name: 'Customer Sales Trend', area: 'Sales', what: 'Each customer month by month, with average and change on last month.', fixed: true, spec: MW('customer', 'amount', true) },

  { id: 'target', name: 'Salesman Target vs Achievement', area: 'Targets, areas and customers', what: 'Each salesman\'s target and net sales month by month, the shortfall or excess and whether the target was met.', fixed: true,
    spec: { source: 'salesman-targets', columns: ['salesman', 'month', 'target', 'net', 'achieved', 'gap', 'excess', 'met'], conds: [], groupBy: 'salesman', chart: 'none', sort: { key: 'month', dir: 'asc' }, detail: true } },
  { id: 'region', name: 'Region Wise', area: 'Targets, areas and customers', what: 'Sales per region: Dubai, Abu Dhabi, Northern Emirates, GCC and export.', spec: by('region') },
  { id: 'region-salesman', name: 'Region + Salesman Wise', area: 'Targets, areas and customers', what: 'Which salesman brought in the most in each region.', spec: by('region', ['salesman']) },
  { id: 'area', name: 'Area Wise', area: 'Targets, areas and customers', what: 'Sales per customer area (Al Quoz, Mussafah, Business Bay…).', spec: by('customerArea') },
  { id: 'area-salesman', name: 'Area + Salesman Wise', area: 'Targets, areas and customers', what: 'Each area\'s sales split by salesman.', spec: by('customerArea', ['salesman']) },
  { id: 'customer-type', name: 'Customer Type Wise', area: 'Targets, areas and customers', what: 'Sales to key accounts, project, trade, export and cash customers.', spec: by('customerType') },
  { id: 'customer-type-category', name: 'Customer Type + Category Wise', area: 'Targets, areas and customers', what: 'What each type of customer bought, by item category.', spec: by('customerType', ['category']) },
  { id: 'segment', name: 'Business Type Wise', area: 'Targets, areas and customers', what: 'Which business types buy the most: contractors, fit-out, facility management, hospitality and the rest.', spec: by('customerCategory') },
  { id: 'business-type-category', name: 'Business Type + Category Wise', area: 'Targets, areas and customers', what: 'What each business type buys, by item category.', spec: by('customerCategory', ['category']) },
  { id: 'business-type-item', name: 'Business Type + Item Wise', area: 'Targets, areas and customers', what: 'Which items each business type buys.', spec: by('customerCategory', ['item']) },
  { id: 'business-type-customer', name: 'Business Type + Customer Wise', area: 'Targets, areas and customers', what: 'The customers in each business type and what they bought.', spec: by('customerCategory', ['customer']) },
  { id: 'segment-salesman', name: 'Business Type + Salesman Wise', area: 'Targets, areas and customers', what: 'Which salesman sells most to each business type.', spec: by('customerCategory', ['salesman']) },
  { id: 'slab', name: 'Customer Slab Wise (ABC)', area: 'Targets, areas and customers', what: 'Sales by customer slab: A customers make most of the revenue.', spec: by('customerSlab', ['customer']) },

  { id: 'profit', name: 'Profit Report', area: 'Profit and analysis', what: 'Sales, cost and margin per invoice.', spec: S({ groupBy: 'invoice' }, ['invoice', 'date', 'customer', 'sku', 'item', 'qty', 'amount', 'cost', 'margin', 'marginPct']) },
  { id: 'summarized', name: 'Summarized Sales Report', area: 'Profit and analysis', what: 'Each month split by transaction mode.', fixed: true, spec: S({ groupBy: 'month', thenBy: ['transactionMode'], sort: null }, ['month', 'transactionMode', 'qty', 'amount', 'vat', 'totalWithVat']) },
  { id: 'sales-cost', name: 'Sales with Cost', area: 'Profit and analysis', what: 'Every line with its cost and margin.', spec: S({}, ['invoice', 'date', 'customer', 'sku', 'item', 'qty', 'rate', 'amount', 'cost', 'margin', 'marginPct']) },
  { id: 'profit-analysis', name: 'Sales Profit Analysis Report', area: 'Profit and analysis', what: 'Margin per customer, then per item.', spec: S({ groupBy: 'customer', thenBy: ['item'] }, ['customer', 'item', 'qty', 'amount', 'cost', 'margin']) },
  { id: 'pending-enquiry', name: 'Pending Enquiry List', area: 'Profit and analysis', what: 'Open enquiries not yet quoted.', fixed: true,
    spec: { source: 'enquiries', columns: ['no', 'date', 'customer', 'subject', 'owner', 'value', 'status'], conds: [{ field: 'status', op: '=', value: 'Open' }], groupBy: '', chart: 'none', sort: { key: 'date', dir: 'asc' } } },

  { id: 'mw-salesman', name: 'Salesman by month', area: 'Month wise', what: 'Each salesman\'s sales by month.', fixed: true, spec: MW('salesman') },
  { id: 'mw-customer', name: 'Customer Month Wise', area: 'Month wise', what: 'Each customer\'s sales by month.', fixed: true, spec: MW('customer') },
  { id: 'mw-sales', name: 'Sales Month Wise', area: 'Month wise', what: 'Total sales by month.', fixed: true, spec: MW('') },
  { id: 'mw-item-qty', name: 'Item Month Wise (Qty)', area: 'Month wise', what: 'Quantity sold of each item by month.', fixed: true, spec: MW('item', 'qty') },
  { id: 'mw-item-price', name: 'Item Month Wise (Price)', area: 'Month wise', what: 'Value sold of each item by month.', fixed: true, spec: MW('item', 'amount') },
  { id: 'mw-customer-category', name: 'Business Type Month Wise', area: 'Month wise', what: 'Sales per business type (customer category) by month.', fixed: true, spec: MW('customerCategory') },
  { id: 'mw-region', name: 'Region Month Wise', area: 'Month wise', what: 'Sales per region by month.', fixed: true, spec: MW('region') },
  { id: 'mw-customer-type', name: 'Customer Type Month Wise', area: 'Month wise', what: 'Sales per customer type by month.', fixed: true, spec: MW('customerType') },
  { id: 'mw-division', name: 'Division Month Wise', area: 'Month wise', what: 'Sales per division by month.', fixed: true, spec: MW('division') },
]

export interface SalesFilters { from?: string; to?: string; code?: '' | 'POS' | 'SI'; docNo?: string; customer?: string; salesman?: string; item?: string; department?: string; category?: string; brand?: string
  detail?: boolean; fromYear?: number; toYear?: number; months?: number[] }
const FILTER_FIELDS: [keyof SalesFilters, string][] = [['docNo', 'invoice'], ['customer', 'customer'], ['salesman', 'salesman'], ['item', 'item'], ['department', 'department'], ['category', 'category'], ['brand', 'brand']]

/** The spec to run for a report with the screen's choices applied. */
export function salesSpec(def: SalesReportDef, f: SalesFilters): BuilderSpec {
  const s = def.spec
  const conds: Cond[] = [...s.conds]
  if (s.source === 'sales-items') {
    if (f.code && !conds.some(c => c.field === 'transactionCode')) conds.push({ field: 'transactionCode', op: '=', value: f.code })
    for (const [k, field] of FILTER_FIELDS) { const v = String(f[k] ?? '').trim(); if (v) conds.push({ field, op: 'contains', value: v }) }
  } else if (s.source === 'salesman-targets') {
    if (f.salesman?.trim()) conds.push({ field: 'salesman', op: 'contains', value: f.salesman.trim() })
  } else {
    if (f.docNo?.trim()) conds.push({ field: 'no', op: 'contains', value: f.docNo.trim() })
    if (f.customer?.trim()) conds.push({ field: 'customer', op: 'contains', value: f.customer.trim() })
  }
  const pivot = s.pivot ? { ...s.pivot, fromYear: f.fromYear, toYear: f.toYear, months: f.months } : null
  return { ...s, id: '', name: def.name, conds, from: pivot ? undefined : f.from, to: pivot ? undefined : f.to, pivot, detail: def.fixed ? s.detail : !!f.detail && !!s.groupBy }
}
