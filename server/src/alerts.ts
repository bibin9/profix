/**
 * Smart alerts (phase 1 of the Zia-style assistant, 15 Dec): rule-based checks on the books that need no AI and cost
 * nothing per use. Each rule is worked out on request from posted documents, and only for what the signed-in user may
 * see: the rule needs the module permission the matching report needs, and only the user's branches count.
 *
 * Rules: overdue invoices, late payers, supplier bills due (and overdue), short stock, slow-moving stock, unusual
 * expenses, margin below the minimum, and the cash flow trend. Every alert says why in plain words and lists the
 * documents, customers or items behind it, so the user can open them from the alert.
 */
import { operatingExpenses } from './ledgercode.js'
import { z } from 'zod'
import type { Tx } from './db.js'
import { can, isFullAdmin, type Principal } from './access.js'
import { D, Decimal } from './money.js'

/** 25 Dec 2026, the app's one date style, inside a sentence. */
const dmy = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
const f2 = (d: Decimal) => d.toFixed(2)
/** 28 Dec: a batch quantity in the item's packs, as the screens say it: "2 CTN 3 BOX (324 PCS)"; "5 PCS" for less than one pack. */
export function inPacks(qty: string | Decimal, uom: string, units: { uom: string; factor: string | number }[]): string {
  const whole = `${D(qty).toDecimalPlaces(4).toString()} ${uom}`, said: string[] = []
  let left = D(qty)
  for (const u of units.filter(x => D(x.factor).gt(1)).sort((a, b) => D(b.factor).cmp(D(a.factor)))) {
    const n = left.div(u.factor).floor()
    if (n.gt(0)) { said.push(`${n.toString()} ${u.uom}`); left = left.minus(n.times(u.factor)) }
  }
  if (!said.length) return whole
  if (left.gt(0)) said.push(`${left.toDecimalPlaces(4).toString()} ${uom}`)
  return `${said.join(' ')} (${whole})`
}
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** What each rule may be set to. Defaults are the ones a small trading company starts with. */
export const AlertSettings = z.object({
  overdueInvoices: z.object({ on: z.boolean().default(true) }).default({ on: true }),
  latePayers: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(365).default(30), count: z.number().int().min(1).max(50).default(3) }).default({ on: true, days: 30, count: 3 }),
  billsDue: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(90).default(7) }).default({ on: true, days: 7 }),
  shortStock: z.object({ on: z.boolean().default(true) }).default({ on: true }),
  slowStock: z.object({ on: z.boolean().default(true), days: z.number().int().min(14).max(730).default(90) }).default({ on: true, days: 90 }),
  unusualExpenses: z.object({ on: z.boolean().default(true), pct: z.number().int().min(10).max(1000).default(50), minAmount: z.number().min(0).max(100000000).default(1000) }).default({ on: true, pct: 50, minAmount: 1000 }),
  lowMargin: z.object({ on: z.boolean().default(true), pct: z.number().min(0).max(95).default(10), days: z.number().int().min(1).max(365).default(30) }).default({ on: true, pct: 10, days: 30 }),
  cashFlow: z.object({ on: z.boolean().default(true), days: z.number().int().min(7).max(90).default(30) }).default({ on: true, days: 30 }),
  customerPrices: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(90).default(7) }).default({ on: true, days: 7 }),
  // BR-104 stage 3: posting documents saved as drafts and not submitted after this many days
  oldDrafts: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(365).default(30) }).default({ on: true, days: 30 }),
  // 26 Dec: every expiry date kept in PROfixs, ahead of the day, and the records that should have one and do not
  licenceExpiry: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(365).default(30) }).default({ on: true, days: 30 }),
  staffDocs: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(365).default(60) }).default({ on: true, days: 60 }),
  batchExpiry: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(365).default(30) }).default({ on: true, days: 30 }),
  quoteExpiry: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(90).default(7) }).default({ on: true, days: 7 }),
  lcExpiry: z.object({ on: z.boolean().default(true), days: z.number().int().min(1).max(180).default(14) }).default({ on: true, days: 14 }),
  missingExpiry: z.object({ on: z.boolean().default(true) }).default({ on: true }),
}).strict()
export type AlertSettings = z.infer<typeof AlertSettings>
export const defaultAlertSettings = (): AlertSettings => AlertSettings.parse({})

export async function alertSettings(tx: Tx, companyId: string): Promise<AlertSettings> {
  const r = (await tx.query<{ settings: unknown }>('SELECT settings FROM alert_settings WHERE company_id=$1', [companyId])).rows[0]
  // a saved value an older build wrote that no longer reads falls back to the defaults, rule by rule
  const ok = AlertSettings.safeParse(r?.settings ?? {})
  return ok.success ? ok.data : defaultAlertSettings()
}

export type Area = 'money_in' | 'money_out' | 'stock' | 'margin' | 'expenses' | 'cash' | 'drafts' | 'expiry'
export type Severity = 'high' | 'medium' | 'info'
export type Open = { kind: 'invoice'; id: string } | { kind: 'bill'; id: string } | { kind: 'item'; sku: string }
  | { kind: 'party'; type: 'customers' | 'suppliers'; id: string } | { kind: 'account'; code: string } | { kind: 'draft'; id: string }
  | { kind: 'quote'; id: string } | { kind: 'page'; module: string; page: string }
export interface AlertRow { key: string; label: string; sub: string; amount?: string; days?: number; open?: Open }
export interface Alert {
  id: keyof AlertSettings; area: Area; severity: Severity; title: string; detail: string; count: number; amount?: string
  rows: AlertRow[]; more: number; report?: { module: string; page: string }
}
export const RULE_LABEL: Record<keyof AlertSettings, string> = {
  overdueInvoices: 'Overdue customer invoices', latePayers: 'Late payers', billsDue: 'Supplier bills due',
  shortStock: 'Short stock', slowStock: 'Slow-moving stock', unusualExpenses: 'Unusual expenses',
  lowMargin: 'Margin below the minimum', cashFlow: 'Cash flow trend', customerPrices: 'Customer prices ending',
  oldDrafts: 'Drafts not submitted',
  licenceExpiry: 'Trade licences expiring', staffDocs: 'Visas, Emirates IDs and passports expiring', batchExpiry: 'Stock batches expiring',
  quoteExpiry: 'Quotations expiring', lcExpiry: 'Letters of credit expiring', missingExpiry: 'Expiry dates not filled in',
}
const ROWS = 8
const money = (d: Decimal) => 'AED ' + Number(d.toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** "expired 3 days ago", "expires today", "expires in 12 days". */
const inDays = (n: number) => n < 0 ? `expired ${-n} day${n === -1 ? '' : 's'} ago` : n === 0 ? 'expires today' : `expires in ${n} day${n === 1 ? '' : 's'}`
/** "3 expired, 2 expiring within 30 days" for a title, after what is counted. */
const expTitle = (rows: { days: number }[], one: string, many: string, within: number) => {
  const past = rows.filter(r => r.days < 0).length, next = rows.length - past, what = rows.length === 1 ? one : many
  return past && next ? `${rows.length} ${what}: ${past} expired, ${next} expiring within ${within} days` : past ? `${past} ${what} expired` : `${next} ${what} expiring within ${within} days`
}
const seesCustomers = (p: Principal) => can(p, 'crm', 'view') || can(p, 'sales', 'view')
const seesSuppliers = (p: Principal) => can(p, 'crm', 'view') || can(p, 'procurement', 'view')

/** Who sees which rule: the same permissions as the report each one comes from. */
export const ruleVisible = (p: Principal, id: keyof AlertSettings): boolean => {
  const fin = can(p, 'finance', 'view'), sales = can(p, 'sales', 'view'), inv = can(p, 'inventory', 'view')
  switch (id) {
    case 'overdueInvoices': case 'latePayers': return fin || sales
    case 'billsDue': case 'unusualExpenses': case 'lowMargin': case 'cashFlow': return fin
    case 'shortStock': return inv
    // BR-103: the sellers who quote those prices
    case 'customerPrices': return fin || can(p, 'sales', 'create')
    // what is lying unsold and what it is worth: stock viewers see the items, cost viewers also the value
    case 'slowStock': return inv
    // BR-104 stage 3: every user has their own drafts; the Owner sees everyone's
    case 'oldDrafts': return fin || sales || inv || can(p, 'procurement', 'view')
    // the same people who can open the record behind each date
    case 'licenceExpiry': return seesCustomers(p) || seesSuppliers(p)
    case 'staffDocs': return can(p, 'hr', 'view')
    case 'batchExpiry': return inv
    case 'quoteExpiry': return sales
    case 'lcExpiry': return fin
    case 'missingExpiry': return seesCustomers(p) || seesSuppliers(p) || can(p, 'hr', 'view') || inv
  }
}

/** Every alert the user may see, worst first. `only` limits to one rule (the drill-down). */
export async function smartAlerts(tx: Tx, p: Principal, on: string, only?: keyof AlertSettings): Promise<{ alerts: Alert[]; settings: AlertSettings; asOf: string }> {
  const s = await alertSettings(tx, p.companyId)
  const br = branchesOf(p)
  const out: Alert[] = []
  const want = (id: keyof AlertSettings) => (!only || only === id) && s[id].on && ruleVisible(p, id)

  // ---- money in: open credit invoices past their due date (opening balances count: they are still owed) ----
  if (want('overdueInvoices') || want('latePayers')) {
    const inv = (await tx.query<{ id: string; docNo: string; customerId: string; name: string; due: string; open: string; days: number }>(
      `SELECT v.id, v.doc_no AS "docNo", v.customer_id AS "customerId", c.name, to_char(v.due_date,'YYYY-MM-DD') AS due,
              v.total - v.paid - v.credited AS open, ($2::date - v.due_date) AS days
         FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
        WHERE v.company_id=$1 AND v.total - v.paid - v.credited > 0.005 AND v.due_date < $2::date AND ($3::text[] IS NULL OR v.branch_id = ANY($3))
        ORDER BY v.due_date, v.doc_no`, [p.companyId, on, br])).rows
    if (want('overdueInvoices') && inv.length) {
      const total = inv.reduce((t, x) => t.plus(x.open), D(0)), worst = Math.max(...inv.map(x => x.days))
      out.push({ id: 'overdueInvoices', area: 'money_in', severity: worst > 60 ? 'high' : 'medium', title: `${inv.length} customer invoice${inv.length === 1 ? '' : 's'} overdue`,
        detail: `${money(total)} past the due date; the oldest is ${worst} day${worst === 1 ? '' : 's'} late.`, count: inv.length, amount: f2(total),
        rows: [...inv].sort((a, b) => b.days - a.days || Number(b.open) - Number(a.open)).slice(0, ROWS).map(x => ({ key: x.id, label: `${x.docNo} · ${x.name}`, sub: `Due ${dmy(x.due)}, ${x.days} days late`, amount: D(x.open).toFixed(2), days: x.days, open: { kind: 'invoice', id: x.id } })),
        more: Math.max(0, inv.length - ROWS), report: { module: 'reports', page: 'receivables-aging' } })
    }
    if (want('latePayers')) {
      const by = new Map<string, { id: string; name: string; n: number; open: Decimal; oldest: number }>()
      for (const x of inv) { const c = by.get(x.customerId) ?? { id: x.customerId, name: x.name, n: 0, open: D(0), oldest: 0 }; c.n++; c.open = c.open.plus(x.open); c.oldest = Math.max(c.oldest, x.days); by.set(x.customerId, c) }
      const late = [...by.values()].filter(c => c.oldest > s.latePayers.days || c.n >= s.latePayers.count).sort((a, b) => b.oldest - a.oldest || b.open.comparedTo(a.open))
      if (late.length) {
        const total = late.reduce((t, c) => t.plus(c.open), D(0))
        out.push({ id: 'latePayers', area: 'money_in', severity: late.some(c => c.oldest > 60) ? 'high' : 'medium', title: `${late.length} late payer${late.length === 1 ? '' : 's'}`,
          detail: `Customers with an invoice over ${s.latePayers.days} days late or ${s.latePayers.count} or more overdue invoices: ${money(total)} owed. Chase them before giving more credit.`, count: late.length, amount: f2(total),
          rows: late.slice(0, ROWS).map(c => ({ key: c.id, label: c.name, sub: `${c.n} overdue invoice${c.n === 1 ? '' : 's'}, oldest ${c.oldest} days late`, amount: f2(c.open), days: c.oldest, open: { kind: 'party', type: 'customers', id: c.id } })),
          more: Math.max(0, late.length - ROWS), report: { module: 'reports', page: 'receivables-aging' } })
      }
    }
  }

  // ---- money out: supplier bills overdue and due within the window ----
  if (want('billsDue')) {
    const until = addDays(on, s.billsDue.days)
    const bills = (await tx.query<{ id: string; docNo: string; supplierInvoiceNo: string; name: string; due: string; open: string; days: number }>(
      `SELECT b.id, b.doc_no AS "docNo", b.supplier_invoice_no AS "supplierInvoiceNo", s.name, to_char(b.due_date,'YYYY-MM-DD') AS due, b.total - b.paid AS open, ($2::date - b.due_date) AS days
         FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id
        WHERE b.company_id=$1 AND b.total - b.paid > 0.005 AND b.due_date <= $3::date AND ($4::text[] IS NULL OR b.branch_id = ANY($4))
        ORDER BY b.due_date, b.doc_no`, [p.companyId, on, until, br])).rows
    if (bills.length) {
      const overdue = bills.filter(b => b.days > 0), total = bills.reduce((t, x) => t.plus(x.open), D(0))
      const overdueSum = overdue.reduce((t, x) => t.plus(x.open), D(0))
      out.push({ id: 'billsDue', area: 'money_out', severity: overdue.length ? 'high' : 'medium',
        title: overdue.length ? `${overdue.length} supplier bill${overdue.length === 1 ? '' : 's'} overdue, ${bills.length - overdue.length} due in ${s.billsDue.days} days` : `${bills.length} supplier bill${bills.length === 1 ? '' : 's'} due in ${s.billsDue.days} days`,
        detail: `${money(total)} to pay by ${until}${overdue.length ? `, of which ${money(overdueSum)} is already past due` : ''}.`, count: bills.length, amount: f2(total),
        rows: bills.slice(0, ROWS).map(b => ({ key: b.id, label: `${b.docNo} · ${b.name}`, sub: `${b.supplierInvoiceNo ? `Their invoice ${b.supplierInvoiceNo}, ` : ''}${b.days > 0 ? `${b.days} days overdue` : b.days === 0 ? 'due today' : `due ${dmy(b.due)}`}`, amount: D(b.open).toFixed(2), days: b.days, open: { kind: 'bill', id: b.id } })),
        more: Math.max(0, bills.length - ROWS), report: { module: 'finance', page: 'payables-due' } })
    }
  }

  // ---- stock below its reorder level, or short against what is held for orders ----
  if (want('shortStock')) {
    const rows = (await tx.query<{ sku: string; name: string; uom: string; wh: string; whName: string; onHand: string; reserved: string; reorder: string; onOrder: string }>(
      `SELECT i.sku, i.name, i.uom, w.id AS wh, w.name AS "whName", coalesce(b.on_hand,0) AS "onHand", coalesce(b.reserved,0) AS reserved, i.reorder_level AS reorder,
              coalesce((SELECT sum(l.qty - l.received_qty) FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id
                         WHERE l.company_id=i.company_id AND l.sku=i.sku AND o.wh=w.id AND o.status IN ('open','partly_received')),0) AS "onOrder"
         FROM item i JOIN warehouse w ON w.company_id=i.company_id AND w.active
         LEFT JOIN stock_balance b ON b.company_id=i.company_id AND b.sku=i.sku AND b.wh=w.id
        WHERE i.company_id=$1 AND i.active AND i.kind='stock' AND ($2::text[] IS NULL OR w.branch_id = ANY($2))
          AND ((i.reorder_level > 0 AND coalesce(b.on_hand,0) - coalesce(b.reserved,0) < i.reorder_level AND (b.sku IS NOT NULL OR EXISTS (SELECT 1 FROM stock_move m WHERE m.company_id=i.company_id AND m.sku=i.sku AND m.wh=w.id)))
               OR coalesce(b.reserved,0) > coalesce(b.on_hand,0))
        ORDER BY (coalesce(b.on_hand,0) - coalesce(b.reserved,0)) - i.reorder_level, i.name`, [p.companyId, br])).rows
    if (rows.length) {
      const short = rows.filter(r => D(r.reserved).gt(r.onHand))
      out.push({ id: 'shortStock', area: 'stock', severity: short.length ? 'high' : 'medium', title: `${rows.length} item${rows.length === 1 ? '' : 's'} short or below reorder level`,
        detail: `${short.length ? `${short.length} cannot cover what is held for orders. ` : ''}Order or transfer before they run out.`, count: rows.length,
        rows: rows.slice(0, ROWS).map(r => {
          const net = D(r.onHand).minus(r.reserved), avail = net.gt(0) ? net : D(0) // a shortage reads 0 available, with what is held beside it
          return { key: `${r.sku}@${r.wh}`, label: `${r.name} (${r.sku}) · ${r.whName}`, sub: `${avail.toFixed(0)} ${r.uom} available${D(r.reserved).gt(0) ? ` (${D(r.reserved).toFixed(0)} held for orders)` : ''}, reorder level ${D(r.reorder).toFixed(0)}${D(r.onOrder).gt(0) ? `, ${D(r.onOrder).toFixed(0)} on order` : ''}`, open: { kind: 'item', sku: r.sku } }
        }),
        more: Math.max(0, rows.length - ROWS), report: { module: 'reports', page: 'low-stock' } })
    }
  }

  // ---- stock lying unsold: on hand, and nothing sold or issued for N days ----
  if (want('slowStock')) {
    const since = addDays(on, -s.slowStock.days)
    const rows = (await tx.query<{ sku: string; name: string; uom: string; qty: string; value: string; last: string | null }>(
      `SELECT i.sku, i.name, i.uom, sum(b.on_hand) AS qty, round(sum(b.on_hand) * coalesce(c.avg_cost, i.std_cost), 2) AS value,
              (SELECT to_char(max(m.move_date),'YYYY-MM-DD') FROM stock_move m WHERE m.company_id=i.company_id AND m.sku=i.sku AND m.kind='issue') AS last
         FROM item i JOIN stock_balance b ON b.company_id=i.company_id AND b.sku=i.sku AND b.on_hand > 0
         JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
         LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku
        WHERE i.company_id=$1 AND i.active AND i.kind='stock' AND ($3::text[] IS NULL OR w.branch_id = ANY($3))
          AND i.created_at::date <= $2::date
          AND NOT EXISTS (SELECT 1 FROM stock_move m WHERE m.company_id=i.company_id AND m.sku=i.sku AND m.kind='issue' AND m.move_date > $2::date)
        GROUP BY i.company_id, i.sku, i.name, i.uom, c.avg_cost, i.std_cost
        ORDER BY 5 DESC, i.name`, [p.companyId, since, br])).rows
    if (rows.length) {
      const cost = can(p, 'finance', 'view') || can(p, 'inventory', 'export')
      const total = rows.reduce((t, r) => t.plus(r.value), D(0))
      out.push({ id: 'slowStock', area: 'stock', severity: 'info', title: `${rows.length} item${rows.length === 1 ? '' : 's'} not sold in ${s.slowStock.days} days`,
        detail: `${cost ? `${money(total)} of stock at cost is` : 'Stock is'} lying unsold. Consider a promotion, a transfer to a busier branch or returning it to the supplier.`, count: rows.length, ...(cost ? { amount: f2(total) } : {}),
        rows: rows.slice(0, ROWS).map(r => ({ key: r.sku, label: `${r.name} (${r.sku})`, sub: `${D(r.qty).toFixed(0)} ${r.uom} on hand · ${r.last ? `last sold ${r.last}` : 'never sold'}`, ...(cost ? { amount: D(r.value).toFixed(2) } : {}), open: { kind: 'item', sku: r.sku } })),
        more: Math.max(0, rows.length - ROWS), report: { module: 'reports', page: 'stock-valuation' } })
    }
  }

  // ---- expenses well above their usual level: this month so far against the average of the three months before ----
  if (want('unusualExpenses')) {
    const m0 = on.slice(0, 7) + '-01', m3 = addMonths(m0, -3)
    const rows = (await tx.query<{ code: string; name: string; now: string; before: string }>(
      `SELECT a.code, a.name,
              coalesce(sum(l.debit - l.credit) FILTER (WHERE j.journal_date >= $2::date AND j.journal_date <= $4::date),0) AS now,
              coalesce(sum(l.debit - l.credit) FILTER (WHERE j.journal_date >= $3::date AND j.journal_date < $2::date),0) AS before
         FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
         JOIN account a ON a.company_id=l.company_id AND a.code=l.account
        WHERE l.company_id=$1 AND a.code = ANY($6) AND j.journal_date >= $3::date AND j.journal_date <= $4::date
          AND ($5::text[] IS NULL OR l.branch_id = ANY($5))
        GROUP BY a.code, a.name`, [p.companyId, m0, m3, on, br, await operatingExpenses(tx, p.companyId)])).rows
    const odd = rows.map(r => ({ ...r, avg: D(r.before).div(3) })).filter(r => D(r.now).gte(s.unusualExpenses.minAmount)
      && D(r.now).gt(r.avg.times(1 + s.unusualExpenses.pct / 100)))
      .sort((a, b) => D(b.now).minus(b.avg).comparedTo(D(a.now).minus(a.avg)))
    if (odd.length) {
      out.push({ id: 'unusualExpenses', area: 'expenses', severity: odd.some(r => r.avg.isZero() || D(r.now).gt(r.avg.times(2))) ? 'high' : 'medium',
        title: `${odd.length} expense account${odd.length === 1 ? '' : 's'} well above normal this month`,
        detail: `Spent so far this month is more than ${s.unusualExpenses.pct}% above the monthly average of the last three months. Check for a duplicate bill or an entry in the wrong account.`, count: odd.length,
        amount: f2(odd.reduce((t, r) => t.plus(r.now), D(0))),
        rows: odd.slice(0, ROWS).map(r => ({ key: r.code, label: `${r.code} ${r.name}`, sub: r.avg.isZero() ? 'Nothing in the last three months' : `Usually ${money(r.avg)} a month, ${D(r.now).div(r.avg).times(100).minus(100).toFixed(0)}% more so far`, amount: D(r.now).toFixed(2), open: { kind: 'account', code: r.code } })),
        more: Math.max(0, odd.length - ROWS), report: { module: 'finance', page: 'financial-statements' } })
    }
  }

  // ---- invoices sold below the minimum margin (delivered stock lines with a cost; no cost is never read as 100%) ----
  if (want('lowMargin')) {
    const since = addDays(on, -(s.lowMargin.days - 1))
    const rows = (await tx.query<{ id: string; docNo: string; name: string; date: string; revenue: string; cost: string }>(
      `SELECT v.id, v.doc_no AS "docNo", c.name, to_char(v.doc_date,'YYYY-MM-DD') AS date,
              sum(l.net * l.delivered_qty / l.qty) AS revenue, sum(l.delivered_value) AS cost
         FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
         JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
        WHERE v.company_id=$1 AND NOT v.opening AND v.doc_date BETWEEN $2::date AND $3::date AND l.stock AND l.delivered_qty > 0 AND l.delivered_value > 0
          AND ($4::text[] IS NULL OR v.branch_id = ANY($4))
        GROUP BY v.id, v.doc_no, c.name, v.doc_date
       HAVING sum(l.net * l.delivered_qty / l.qty) > 0`, [p.companyId, since, on, br])).rows
    const low = rows.map(r => { const rev = D(r.revenue), cost = D(r.cost); return { ...r, rev, cost, pct: rev.minus(cost).div(rev).times(100) } })
      .filter(r => r.pct.lt(s.lowMargin.pct)).sort((a, b) => a.pct.comparedTo(b.pct))
    if (low.length) {
      const loss = low.filter(r => r.pct.lt(0))
      out.push({ id: 'lowMargin', area: 'margin', severity: loss.length ? 'high' : 'medium', title: `${low.length} invoice${low.length === 1 ? '' : 's'} below ${s.lowMargin.pct}% margin`,
        detail: `In the last ${s.lowMargin.days} days${loss.length ? `, ${loss.length} sold below cost` : ''}. Check the price or the discount given.`, count: low.length,
        rows: low.slice(0, ROWS).map(r => ({ key: r.id, label: `${r.docNo} · ${r.name}`, sub: `${r.date} · margin ${r.pct.toFixed(1)}% on ${money(r.rev)} of goods`, amount: r.rev.minus(r.cost).toFixed(2), open: { kind: 'invoice', id: r.id } })),
        more: Math.max(0, low.length - ROWS), report: { module: 'reports', page: 'sales-margin' } })
    }
  }

  // ---- cash flow: money in and out of bank and cash over the last N days, the N days before, and what is due next ----
  if (want('cashFlow')) {
    const n = s.cashFlow.days, from = addDays(on, -(n - 1)), prevFrom = addDays(from, -n), ahead = addDays(on, n)
    const c = (await tx.query<{ balance: string; inNow: string; outNow: string; inPrev: string; outPrev: string }>(
      `SELECT coalesce(sum(l.debit - l.credit),0) AS balance,
              coalesce(sum(l.debit) FILTER (WHERE j.journal_date >= $2::date),0) AS "inNow", coalesce(sum(l.credit) FILTER (WHERE j.journal_date >= $2::date),0) AS "outNow",
              coalesce(sum(l.debit) FILTER (WHERE j.journal_date >= $3::date AND j.journal_date < $2::date),0) AS "inPrev",
              coalesce(sum(l.credit) FILTER (WHERE j.journal_date >= $3::date AND j.journal_date < $2::date),0) AS "outPrev"
         FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
         JOIN account a ON a.company_id=l.company_id AND a.code=l.account AND a.bank
        WHERE l.company_id=$1 AND j.journal_date <= $4::date AND ($5::text[] IS NULL OR l.branch_id = ANY($5))
          -- money moved between our own bank and cash accounts is neither in nor out
          AND EXISTS (SELECT 1 FROM journal_line x JOIN account xa ON xa.company_id=x.company_id AND xa.code=x.account WHERE x.company_id=j.company_id AND x.journal_id=j.id AND NOT xa.bank)`, [p.companyId, from, prevFrom, on, br])).rows[0]!
    const due = (await tx.query<{ ar: string; ap: string }>(
      `SELECT (SELECT coalesce(sum(v.total - v.paid - v.credited),0) FROM sales_invoice v WHERE v.company_id=$1 AND v.total - v.paid - v.credited > 0.005 AND v.due_date BETWEEN $2::date AND $3::date AND ($4::text[] IS NULL OR v.branch_id = ANY($4))) AS ar,
              (SELECT coalesce(sum(b.total - b.paid),0) FROM purchase_bill b WHERE b.company_id=$1 AND b.total - b.paid > 0.005 AND b.due_date <= $3::date AND ($4::text[] IS NULL OR b.branch_id = ANY($4))) AS ap`,
      [p.companyId, on, ahead, br])).rows[0]!
    const netNow = D(c.inNow).minus(c.outNow), netPrev = D(c.inPrev).minus(c.outPrev)
    const projected = D(c.balance).plus(due.ar).minus(due.ap)
    const falling = netNow.lt(0), short = projected.lt(0)
    if (falling || short) {
      out.push({ id: 'cashFlow', area: 'cash', severity: short ? 'high' : 'medium',
        title: short ? `Cash may run short in the next ${n} days` : `More cash went out than came in over the last ${n} days`,
        detail: `Bank and cash today ${money(D(c.balance))}. Last ${n} days: in ${money(D(c.inNow))}, out ${money(D(c.outNow))} (net ${money(netNow)}; the ${n} days before: net ${money(netPrev)}). `
          + `Next ${n} days: customers owe ${money(D(due.ar))} falling due, bills to pay ${money(D(due.ap))}, leaving about ${money(projected)}.`,
        count: 1, amount: f2(projected),
        rows: [
          { key: 'balance', label: 'Bank and cash today', sub: 'Book balance of every bank and cash account', amount: D(c.balance).toFixed(2) },
          { key: 'net', label: `Net cash flow, last ${n} days`, sub: `In ${money(D(c.inNow))}, out ${money(D(c.outNow))}`, amount: netNow.toFixed(2) },
          { key: 'prev', label: `Net cash flow, the ${n} days before`, sub: `In ${money(D(c.inPrev))}, out ${money(D(c.outPrev))}`, amount: netPrev.toFixed(2) },
          { key: 'ar', label: `Customer invoices falling due in ${n} days`, sub: 'Not yet overdue', amount: D(due.ar).toFixed(2) },
          { key: 'ap', label: `Supplier bills to pay by ${ahead}`, sub: 'Including any already overdue', amount: D(due.ap).toFixed(2) },
        ], more: 0, report: { module: 'finance', page: 'cash-flow' } })
    }
  }

  // ---- BR-103: fixed customer prices that end soon; after the last day lines fall back to the price list ----
  if (want('customerPrices')) {
    const rows = (await tx.query<{ id: string; customerId: string | null; customerName: string; sku: string; itemName: string; uom: string; price: string; currency: string; validTo: string; days: number }>(
      `SELECT cp.id, cp.customer_id AS "customerId", COALESCE(c.name, g.name) AS "customerName", cp.sku, i.name AS "itemName", cp.uom, cp.price AS price, cp.currency,
              to_char(cp.valid_to,'YYYY-MM-DD') AS "validTo", (cp.valid_to - $2::date) AS days
         FROM customer_price cp LEFT JOIN party c ON c.company_id=cp.company_id AND c.id=cp.customer_id LEFT JOIN customer_group g ON g.company_id=cp.company_id AND g.id=cp.customer_group_id JOIN item i ON i.company_id=cp.company_id AND i.sku=cp.sku
        WHERE cp.company_id=$1 AND cp.valid_to IS NOT NULL AND cp.valid_to >= $2::date AND cp.valid_to <= $2::date + $3::int AND cp.valid_from <= $2::date
          -- a following price for the same customer, item and unit takes over: nothing ends for the seller
          AND NOT EXISTS (SELECT 1 FROM customer_price n WHERE n.company_id=cp.company_id AND n.customer_id IS NOT DISTINCT FROM cp.customer_id AND n.customer_group_id IS NOT DISTINCT FROM cp.customer_group_id AND n.sku=cp.sku AND n.uom=cp.uom AND n.valid_from = cp.valid_to + 1)
        ORDER BY cp.valid_to, COALESCE(c.name, g.name), cp.sku`, [p.companyId, on, s.customerPrices.days])).rows
    if (rows.length) {
      const soonest = Math.min(...rows.map(r => r.days))
      out.push({ id: 'customerPrices', area: 'margin', severity: soonest <= 2 ? 'high' : 'medium',
        title: `${rows.length} customer price${rows.length === 1 ? '' : 's'} ending within ${s.customerPrices.days} days`,
        detail: `After the last day, quotations and invoices for ${rows.length === 1 ? 'this customer' : 'these customers'} start from the price list again. Agree a new price with the customer, or let it end.`,
        count: rows.length,
        rows: rows.slice(0, ROWS).map(r => ({ key: r.id, label: `${r.customerName} · ${r.sku} ${r.itemName}`, sub: `${r.currency} ${D(r.price).toFixed(2)} a ${r.uom}, ${r.days === 0 ? 'last day today' : `ends ${r.validTo}, in ${r.days} day${r.days === 1 ? '' : 's'}`}`,
          days: r.days, ...(r.customerId ? { open: { kind: 'party', type: 'customers', id: r.customerId } } : {}) })),
        more: Math.max(0, rows.length - ROWS), report: { module: 'sales', page: 'price-lists' } })
    }
  }

  // ---- BR-104 stage 3: drafts of posting documents left unsubmitted: the maker's own (the Owner sees every one) ----
  if (want('oldDrafts')) {
    const all = isFullAdmin(p)
    const rows = (await tx.query<{ id: string; draftNo: string; type: string; party: string; amount: string | null; days: number; maker: string | null }>(
      `SELECT d.id, d.draft_no AS "draftNo", d.doc_type AS type, d.party_name AS party, d.amount::text AS amount, ($2::date - d.created_at::date) AS days, u.name AS maker
         FROM posting_draft d LEFT JOIN app_user u ON u.company_id=d.company_id AND u.id=d.created_by
        WHERE d.company_id=$1 AND d.status='draft' AND d.created_at::date <= $2::date - $3::int AND ($4::boolean OR d.created_by=$5)
          AND ($6::text[] IS NULL OR d.branch_id IS NULL OR d.branch_id = ANY($6))
        ORDER BY d.created_at`, [p.companyId, on, s.oldDrafts.days, all, p.userId, br])).rows
    if (rows.length) {
      const total = rows.reduce((t, x) => t.plus(x.amount ?? 0), D(0))
      out.push({ id: 'oldDrafts', area: 'drafts', severity: rows.some(r => r.days > s.oldDrafts.days * 2) ? 'high' : 'medium',
        title: `${rows.length} draft${rows.length === 1 ? '' : 's'} not submitted for over ${s.oldDrafts.days} days`,
        detail: 'Nothing in these is posted to stock or the books. Submit each one, or delete it if it is no longer needed.',
        count: rows.length, amount: f2(total),
        rows: rows.slice(0, ROWS).map(r => ({ key: r.id, label: `${r.draftNo} · ${r.type.replace(/_/g, ' ')}${r.party ? ` · ${r.party}` : ''}`,
          sub: `${r.days} days old${all && r.maker ? `, saved by ${r.maker}` : ''}`, ...(r.amount != null ? { amount: D(r.amount).toFixed(2) } : {}), days: r.days, open: { kind: 'draft' as const, id: r.id } })),
        more: Math.max(0, rows.length - ROWS) })
    }
  }

  // ---- 26 Dec: every expiry date, ahead of the day ----
  const kinds = [...(seesCustomers(p) ? ['customer'] : []), ...(seesSuppliers(p) ? ['supplier'] : [])]
  // outside the UAE there is no UAE trade licence, and a person has none
  const UAE_COMPANY = `x.active AND x.party_type <> 'individual' AND x.country='AE' AND x.id <> 'c-walkin'`
  if (want('licenceExpiry')) {
    const rows = (await tx.query<{ id: string; kind: 'customer' | 'supplier'; name: string; no: string; on: string; days: number }>(
      `SELECT x.id, x.kind, x.name, x.trade_licence_no AS no, to_char(x.trade_licence_expiry,'YYYY-MM-DD') AS on, (x.trade_licence_expiry - $2::date) AS days
         FROM party x WHERE x.company_id=$1 AND x.kind = ANY($4) AND x.active AND x.party_type <> 'individual' AND x.trade_licence_expiry <= $2::date + $3::int
        ORDER BY x.trade_licence_expiry, x.name`, [p.companyId, on, s.licenceExpiry.days, kinds])).rows
    if (rows.length) out.push({ id: 'licenceExpiry', area: 'expiry', severity: rows[0]!.days < 0 ? 'high' : 'medium', title: expTitle(rows, 'trade licence', 'trade licences', s.licenceExpiry.days),
      detail: 'Ask each company for its renewed trade licence, then enter the new date on its record.', count: rows.length,
      rows: rows.slice(0, ROWS).map(r => ({ key: r.id, label: r.name, sub: `${r.kind === 'customer' ? 'Customer' : 'Supplier'}${r.no ? `, licence ${r.no}` : ''}, ${inDays(r.days)} (${dmy(r.on)})`, days: r.days, open: { kind: 'party', type: `${r.kind}s`, id: r.id } })),
      more: Math.max(0, rows.length - ROWS) })
  }
  const STAFF = `FROM employee e WHERE e.company_id=$1 AND e.status='Active' AND ($2::text[] IS NULL OR e.branch_id = ANY($2))`
  const docsPage = { module: 'hr', page: 'documents' }
  if (want('staffDocs')) {
    const rows = (await tx.query<{ id: string; name: string; no: string; doc: string; on: string; days: number }>(
      `SELECT e.id, e.name, e.emp_no AS no, d.doc, to_char(d.exp,'YYYY-MM-DD') AS on, (d.exp - $3::date) AS days
         ${STAFF.replace(' WHERE', ` CROSS JOIN LATERAL (VALUES ('Visa', e.visa_expiry), ('Emirates ID', e.eid_expiry), ('Passport', e.passport_expiry)) d(doc, exp) WHERE`)} AND d.exp <= $3::date + $4::int
        ORDER BY d.exp, e.name`, [p.companyId, br, on, s.staffDocs.days])).rows
    if (rows.length) out.push({ id: 'staffDocs', area: 'expiry', severity: rows[0]!.days < 15 ? 'high' : 'medium', title: expTitle(rows, 'staff document', 'staff documents', s.staffDocs.days),
      detail: 'Visas, Emirates IDs and passports. Renew each one, then enter the new date in Visas & Documents.', count: rows.length,
      rows: rows.slice(0, ROWS).map(r => ({ key: `${r.id}-${r.doc}`, label: `${r.name} · ${r.doc}`, sub: `${r.no}, ${inDays(r.days)} (${dmy(r.on)})`, days: r.days, open: { kind: 'page', ...docsPage } })),
      more: Math.max(0, rows.length - ROWS), report: docsPage })
  }
  if (want('batchExpiry')) {
    // a batch cannot be sold from its expiry day on, so that day already counts as expired
    const rows = (await tx.query<{ sku: string; name: string; uom: string; wh: string; whName: string; batch: string; qty: string; on: string; days: number; units: { uom: string; factor: string }[] }>(
      `SELECT s.sku, i.name, i.uom, s.wh, w.name AS "whName", s.batch_no AS batch, s.on_hand AS qty, to_char(b.expiry_date,'YYYY-MM-DD') AS on, (b.expiry_date - $2::date) AS days,
              COALESCE((SELECT json_agg(json_build_object('uom', u.uom, 'factor', u.factor::text)) FROM item_unit u WHERE u.company_id=s.company_id AND u.sku=s.sku), '[]') AS units
         FROM stock_batch s JOIN item_batch b ON b.company_id=s.company_id AND b.sku=s.sku AND b.batch_no=s.batch_no
         JOIN item i ON i.company_id=s.company_id AND i.sku=s.sku JOIN warehouse w ON w.company_id=s.company_id AND w.id=s.wh
        WHERE s.company_id=$1 AND s.on_hand > 0 AND b.expiry_date <= $2::date + $3::int AND ($4::text[] IS NULL OR w.branch_id = ANY($4))
        ORDER BY b.expiry_date, i.name, s.wh`, [p.companyId, on, s.batchExpiry.days, br])).rows
    if (rows.length) out.push({ id: 'batchExpiry', area: 'expiry', severity: rows[0]!.days <= 0 ? 'high' : 'medium', title: expTitle(rows.map(r => ({ days: r.days <= 0 ? -1 : r.days })), 'stock batch', 'stock batches', s.batchExpiry.days),
      detail: 'Sell the earliest first. An expired batch cannot be sold: write it off, or return it to the supplier.', count: rows.length,
      rows: rows.slice(0, ROWS).map(r => ({ key: `${r.sku}@${r.wh}@${r.batch}`, label: `${r.name} (${r.sku}) · batch ${r.batch}`, sub: `${inPacks(r.qty, r.uom, r.units)} in ${r.whName}, ${inDays(r.days)} (${dmy(r.on)})`, days: r.days, open: { kind: 'item', sku: r.sku } })),
      more: Math.max(0, rows.length - ROWS), report: { module: 'inventory', page: 'batches' } })
  }
  if (want('quoteExpiry')) {
    const rows = (await tx.query<{ id: string; docNo: string; name: string; total: string; on: string; days: number }>(
      `SELECT q.id, q.doc_no AS "docNo", c.name, q.total, to_char(q.valid_until,'YYYY-MM-DD') AS on, (q.valid_until - $2::date) AS days
         FROM quotation q JOIN party c ON c.company_id=q.company_id AND c.id=q.customer_id
        WHERE q.company_id=$1 AND q.status::text IN ('ready','sent') AND q.valid_until BETWEEN $2::date AND $2::date + $3::int AND ($4::text[] IS NULL OR q.branch_id = ANY($4))
        ORDER BY q.valid_until, q.doc_no`, [p.companyId, on, s.quoteExpiry.days, br])).rows
    if (rows.length) out.push({ id: 'quoteExpiry', area: 'expiry', severity: rows[0]!.days <= 2 ? 'high' : 'medium', title: expTitle(rows, 'quotation', 'quotations', s.quoteExpiry.days),
      detail: 'Not ordered yet. Call the customer, or give a later expiry date.', count: rows.length,
      rows: rows.slice(0, ROWS).map(r => ({ key: r.id, label: `${r.docNo} · ${r.name}`, sub: `${inDays(r.days)[0]!.toUpperCase()}${inDays(r.days).slice(1)} (${dmy(r.on)})`, days: r.days, open: { kind: 'quote', id: r.id } })),
      more: Math.max(0, rows.length - ROWS), report: { module: 'sales', page: 'quotations' } })
  }
  if (want('lcExpiry')) {
    // only an LC whose documents have not come yet: after that its expiry no longer matters
    const rows = (await tx.query<{ id: string; docNo: string; name: string; on: string; days: number }>(
      `SELECT l.id, l.doc_no AS "docNo", x.name, to_char(l.expiry,'YYYY-MM-DD') AS on, (l.expiry - $2::date) AS days
         FROM letter_of_credit l JOIN party x ON x.company_id=l.company_id AND x.id=l.supplier_id
        WHERE l.company_id=$1 AND l.status='Open' AND l.expiry <= $2::date + $3::int AND ($4::text[] IS NULL OR l.branch_id = ANY($4))
        ORDER BY l.expiry, l.doc_no`, [p.companyId, on, s.lcExpiry.days, br])).rows
    if (rows.length) out.push({ id: 'lcExpiry', area: 'expiry', severity: rows[0]!.days <= 3 ? 'high' : 'medium', title: expTitle(rows, 'letter of credit', 'letters of credit', s.lcExpiry.days),
      detail: 'The supplier must present the shipping documents before the expiry, or the bank has to amend it.', count: rows.length,
      rows: rows.slice(0, ROWS).map(r => ({ key: r.id, label: `${r.docNo} · ${r.name}`, sub: `${inDays(r.days)[0]!.toUpperCase()}${inDays(r.days).slice(1)} (${dmy(r.on)})`, days: r.days, open: { kind: 'page', module: 'procurement', page: 'lcs' } })),
      more: Math.max(0, rows.length - ROWS), report: { module: 'procurement', page: 'lcs' } })
  }
  // records that should carry an expiry date and do not: saved before it was required, brought in from a file, or not issued yet
  if (want('missingExpiry')) {
    const parties = kinds.length ? (await tx.query<{ id: string; kind: 'customer' | 'supplier'; name: string }>(
      `SELECT x.id, x.kind, x.name FROM party x WHERE x.company_id=$1 AND x.kind = ANY($2) AND ${UAE_COMPANY} AND x.trade_licence_expiry IS NULL AND coalesce(x.stage,'') NOT IN ('Lead','Inactive') ORDER BY x.name`, [p.companyId, kinds])).rows : []
    const staff = can(p, 'hr', 'view') ? (await tx.query<{ id: string; name: string; docs: string }>(
      `SELECT * FROM (SELECT e.id, e.name, concat_ws(', ', CASE WHEN e.visa_type <> 'National' AND e.visa_expiry IS NULL THEN 'Visa' END, CASE WHEN e.eid_expiry IS NULL THEN 'Emirates ID' END, CASE WHEN e.passport_expiry IS NULL THEN 'Passport' END) AS docs ${STAFF}) t WHERE docs <> '' ORDER BY name`, [p.companyId, br])).rows : []
    const lots = can(p, 'inventory', 'view') ? (await tx.query<{ sku: string; name: string; batch: string }>(
      `SELECT DISTINCT i.sku, i.name, b.batch_no AS batch FROM item_batch b JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku AND i.has_expiry
         JOIN stock_batch s ON s.company_id=b.company_id AND s.sku=b.sku AND s.batch_no=b.batch_no AND s.on_hand > 0 JOIN warehouse w ON w.company_id=s.company_id AND w.id=s.wh
        WHERE b.company_id=$1 AND b.expiry_date IS NULL AND ($2::text[] IS NULL OR w.branch_id = ANY($2)) ORDER BY i.name, b.batch_no`, [p.companyId, br])).rows : []
    const n = parties.length + staff.length + lots.length
    const part = (k: number, one: string, many: string) => k ? [`${k} ${k === 1 ? one : many}`] : []
    // staff first: they are the fewest and the most urgent
    const rows: AlertRow[] = [...staff.map(r => ({ key: r.id, label: r.name, sub: `Employee, no date for: ${r.docs}`, open: { kind: 'page' as const, ...docsPage } })),
      ...lots.map(r => ({ key: `${r.sku}@${r.batch}`, label: `${r.name} (${r.sku}) · batch ${r.batch}`, sub: 'Stock batch, no expiry date', open: { kind: 'item' as const, sku: r.sku } })),
      ...parties.map(r => ({ key: r.id, label: r.name, sub: `${r.kind === 'customer' ? 'Customer' : 'Supplier'}, no trade licence expiry`, open: { kind: 'party' as const, type: `${r.kind}s` as const, id: r.id } }))]
    if (n) out.push({ id: 'missingExpiry', area: 'expiry', severity: 'medium', title: `${n} record${n === 1 ? '' : 's'} with no expiry date`,
      detail: `${[...part(staff.length, 'employee', 'employees'), ...part(lots.length, 'stock batch', 'stock batches'), ...part(parties.filter(x => x.kind === 'customer').length, 'customer', 'customers'), ...part(parties.filter(x => x.kind === 'supplier').length, 'supplier', 'suppliers')].join(', ')}. No alert can come for these until the date is filled in.`, count: n,
      rows: rows.slice(0, ROWS), more: Math.max(0, n - ROWS) })
  }

  const rank: Record<Severity, number> = { high: 0, medium: 1, info: 2 }
  out.sort((a, b) => rank[a.severity] - rank[b.severity])
  return { alerts: out, settings: s, asOf: on }
}

function addMonths(iso: string, n: number) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10) }
