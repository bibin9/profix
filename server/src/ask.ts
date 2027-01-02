/**
 * AI Ask (phase 2 of the Zia-style assistant, 15 Dec): a plain-language question, such as "sales last month by
 * customer", answered by Claude from the company's existing reports.
 *
 * How it stays safe:
 * - Claude never sees the database and never writes SQL. It can only call the read-only tools below. Each tool runs
 *   with the signed-in user's own role and branches, through the same checks as the report it comes from, so a
 *   question can never return more than the user could open on a report screen. A tool the role may not use answers
 *   "not allowed" and Claude says so.
 * - Figures in the table and chart come straight from the tool results, never from Claude's text.
 * - It is a paid add-on, off by default. The company's administrator sets the company's own Anthropic API key (kept
 *   encrypted, never sent back to a browser) and a monthly token cap; every question is logged with its tokens.
 */
import { operatingExpenses } from './ledgercode.js'
import crypto from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Tx } from './db.js'
import { can, type Principal } from './access.js'
import { D, Decimal } from './money.js'
import { availableTotal, committedAt } from './backorders.js'
import { smartAlerts } from './alerts.js'
import { crmSql } from './crmAccess.js'
import { ticketSetup } from './tickets.js'
import { customerSuggestions, opens, suggestionsOn } from './crmSuggest.js'

/* ---------------- settings and the key ---------------- */

export const AI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const
export type AiModel = typeof AI_MODELS[number]
export const MODEL_LABEL: Record<AiModel, string> = { 'claude-opus-5-5': 'Claude Opus 5.5 (best answers)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (faster, cheaper)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (cheapest)' }

/** The key that encrypts stored API keys: PROFIX_SECRET_KEY when the server has one (recommended), otherwise one
 *  derived from the database address, so a copy of the database alone does not reveal the key. */
function secretKey(): Buffer {
  const s = process.env.PROFIX_SECRET_KEY || `profix-ai-key:${process.env.DATABASE_URL ?? ''}:${process.env.DATABASE_OWNER_URL ?? ''}`
  return crypto.createHash('sha256').update(s).digest()
}
export function sealKey(plain: string): string {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv)
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64')
}
export function openKey(sealed: string): string | null {
  try {
    const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', secretKey(), b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
  } catch { return null }
}

export interface AiSettingsRow { enabled: boolean; /** Phase 5: supplier bills read from their file */ readBills: boolean; /** CRM stage 4: customer summaries and message drafts */ crmHelp: boolean; apiKeyEnc: string | null; keyHint: string | null; model: AiModel; monthlyTokenCap: number; updatedAt: string | null; updatedBy: string | null }
export async function aiSettings(tx: Tx, companyId: string): Promise<AiSettingsRow> {
  const r = (await tx.query<AiSettingsRow>(`SELECT enabled, read_bills AS "readBills", crm_help AS "crmHelp", api_key_enc AS "apiKeyEnc", key_hint AS "keyHint", model, monthly_token_cap AS "monthlyTokenCap",
      to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt", (SELECT name FROM app_user u WHERE u.company_id=s.company_id AND u.id=s.updated_by) AS "updatedBy"
     FROM ai_settings s WHERE company_id=$1`, [companyId])).rows[0]
  return r ? { ...r, model: (AI_MODELS as readonly string[]).includes(r.model) ? r.model : 'claude-opus-5-5' } : { enabled: false, readBills: false, crmHelp: false, apiKeyEnc: null, keyHint: null, model: 'claude-opus-5-5', monthlyTokenCap: 300000, updatedAt: null, updatedBy: null }
}

/** Tokens used this calendar month (Dubai time), for the whole company. */
export async function monthUsage(tx: Tx, companyId: string) {
  const r = (await tx.query<{ used: string; questions: string; bills: string; written: string; month: string }>(
    `SELECT coalesce(sum(input_tokens + output_tokens),0) AS used, count(*) FILTER (WHERE status='ok' AND NOT tools && ARRAY['read_bill','crm_brief','crm_draft']) AS questions,
            count(*) FILTER (WHERE status='ok' AND tools && ARRAY['crm_brief','crm_draft']) AS written,
            count(*) FILTER (WHERE status='ok' AND 'read_bill' = ANY(tools)) AS bills, to_char(date_trunc('month', now()),'YYYY-MM') AS month
       FROM ai_usage WHERE company_id=$1 AND at >= date_trunc('month', now())`, [companyId])).rows[0]!
  return { used: Number(r.used), questions: Number(r.questions), bills: Number(r.bills), written: Number(r.written), month: r.month }
}

/* ---------------- the tools: read-only, each with the user's own permissions ---------------- */

type Col = { key: string; label: string; type: 'text' | 'money' | 'number' | 'pct' }
export interface ToolData { ref: string; title: string; columns: Col[]; rows: Record<string, string | number | null>[]; totals?: Record<string, string>; notes?: string[]; report?: { module: string; page: string } }
class NotAllowed extends Error {}
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const f2 = (d: Decimal) => d.toFixed(2)
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
const seesSales = (p: Principal) => can(p, 'sales', 'view') || can(p, 'finance', 'view')
const seesMargin = (p: Principal) => can(p, 'finance', 'view')

const SALES_BY = ['customer', 'item', 'category', 'brand', 'branch', 'salesman', 'month'] as const
const PURCH_BY = ['supplier', 'item', 'branch', 'month'] as const
const EXP_BY = ['account', 'month'] as const
const LEADS_BY = ['status', 'source', 'owner', 'month'] as const
const DEALS_BY = ['stage', 'owner', 'customer', 'lost_reason', 'month'] as const
const COMPLAINTS_BY = ['status', 'category', 'priority', 'customer', 'owner'] as const

/** The tool list Claude sees. Strict schemas: the inputs are checked again with zod before anything runs. */
export const TOOLS: Anthropic.Beta.BetaTool[] = [
  { name: 'sales_summary', strict: true, description: 'Sales before VAT, less credit notes, for a date range, grouped one way. Use for questions about sales, revenue, best customers or items, sales by branch, salesman or month. Margin is included only when the user may see cost.',
    input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to', 'group_by', 'top'], properties: {
      from: { type: 'string', description: 'First day, YYYY-MM-DD' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD' },
      group_by: { type: 'string', enum: [...SALES_BY] }, top: { type: 'integer', description: 'How many rows, largest first (1-50)' } } } },
  { name: 'purchases_summary', strict: true, description: 'Purchases for a date range grouped one way: supplier bills (before VAT) for finance users, otherwise purchase orders placed.',
    input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to', 'group_by', 'top'], properties: {
      from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: [...PURCH_BY] }, top: { type: 'integer' } } } },
  { name: 'receivables', strict: true, description: 'What customers owe today: open invoices by customer with ageing buckets (current, 1-30, 31-60, 61-90, over 90 days past due). Use for "who owes us", "overdue invoices", "late payers".',
    input_schema: { type: 'object', additionalProperties: false, required: ['overdue_only', 'top'], properties: { overdue_only: { type: 'boolean' }, top: { type: 'integer' } } } },
  { name: 'payables', strict: true, description: 'What we owe suppliers today: open bills by supplier with ageing buckets. Use for "what do we owe", "bills due".',
    input_schema: { type: 'object', additionalProperties: false, required: ['top'], properties: { top: { type: 'integer' } } } },
  { name: 'profit_and_loss', strict: true, description: 'Profit and loss for a date range: revenue, cost of sales, gross profit and margin, expenses, net profit.',
    input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' } } } },
  { name: 'expenses', strict: true, description: 'Operating expenses (accounts 6000 and up) for a date range, by account or by month.',
    input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to', 'group_by', 'top'], properties: { from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: [...EXP_BY] }, top: { type: 'integer' } } } },
  { name: 'stock_on_hand', strict: true, description: 'Stock on hand by item in the user\'s branches, optionally only items below their reorder level, or matching a word in the name or code. Value at cost only for users who may see cost.',
    input_schema: { type: 'object', additionalProperties: false, required: ['search', 'below_reorder_only', 'top'], properties: { search: { type: 'string', description: 'Word to match in item name or code, or empty' }, below_reorder_only: { type: 'boolean' }, top: { type: 'integer' } } } },
  { name: 'smart_alerts', strict: true, description: 'The smart alerts the user can see today: overdue invoices, late payers, bills due, short and slow stock, unusual expenses, low margin, cash flow trend. Use for "what needs my attention".',
    input_schema: { type: 'object', additionalProperties: false, required: [], properties: {} } },
  { name: 'leads_summary', strict: true, description: 'CRM leads added in a date range, counted one way, with how many became customers. Use for questions about new leads, lead sources and conversion.',
    input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to', 'group_by', 'top'], properties: { from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: [...LEADS_BY] }, top: { type: 'integer' } } } },
  { name: 'deals_summary', strict: true, description: 'CRM deals grouped one way with their value before VAT. which=open: the pipeline today (the dates are not used); won or lost: deals closed that way in the date range. Use for questions about the pipeline, deals won or lost, and why deals are lost (group_by lost_reason).',
    input_schema: { type: 'object', additionalProperties: false, required: ['which', 'from', 'to', 'group_by', 'top'], properties: { which: { type: 'string', enum: ['open', 'won', 'lost'] }, from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: [...DEALS_BY] }, top: { type: 'integer' } } } },
  { name: 'complaints_summary', strict: true, description: 'Customer complaints opened in a date range, counted one way, with how many are still open.',
    input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to', 'group_by', 'top'], properties: { from: { type: 'string' }, to: { type: 'string' }, group_by: { type: 'string', enum: [...COMPLAINTS_BY] }, top: { type: 'integer' } } } },
  { name: 'customer_suggestions', strict: true, description: 'Customers who need a contact, worked out from their buying habits: stopped buying at their usual pace, items due to be bought again, sales or margin that fell, items similar customers buy. Use for "which customers are we losing", "who should I call".',
    input_schema: { type: 'object', additionalProperties: false, required: ['top'], properties: { top: { type: 'integer' } } } },
  { name: 'show_answer', strict: true, description: 'Give the final answer. Call this once, last. `answer` is two to four plain sentences for the user, quoting figures only from tool results. `data_ref` is the ref of the tool result to show as a table (or empty). `chart` is how to draw it.',
    input_schema: { type: 'object', additionalProperties: false, required: ['answer', 'data_ref', 'chart'], properties: {
      answer: { type: 'string' }, data_ref: { type: 'string' }, chart: { type: 'string', enum: ['bar', 'line', 'pie', 'none'] } } } },
]

/** Left out for a role with no CRM. */
const CRM_TOOLS = new Set(['leads_summary', 'deals_summary', 'complaints_summary', 'customer_suggestions'])

const clampTop = (n: number) => Math.max(1, Math.min(50, Math.round(n || 10)))
const period = (from: string, to: string) => { const a = dateStr.parse(from), b = dateStr.parse(to); if (b < a) throw new Error('The end date is before the start date.'); return [a, b] as const }

/** Run one tool for this user. `inject` calls an existing report endpoint with the user's own session. */
export async function runTool(tx: Tx, p: Principal, name: string, input: Record<string, unknown>, ref: string, inject: (url: string) => Promise<{ status: number; body: any }>, on: string): Promise<ToolData> {
  const br = branchesOf(p)
  switch (name) {
    case 'sales_summary': {
      if (!seesSales(p)) throw new NotAllowed('Your role cannot see sales.')
      const q = z.object({ from: z.string(), to: z.string(), group_by: z.enum(SALES_BY), top: z.number() }).parse(input)
      const [from, to] = period(q.from, q.to)
      const key = { customer: 'c.id', item: 'f.sku', category: "coalesce(nullif(i.category,''),'No category')", brand: "coalesce(nullif(i.brand,''),'No brand')", branch: 'b.id', salesman: "coalesce(f.sm,'')", month: "to_char(f.d,'YYYY-MM')" }[q.group_by]
      const label = { customer: 'c.name', item: "i.name || ' (' || f.sku || ')'", category: key, brand: key, branch: 'b.name', salesman: "coalesce(u.name,'No salesman')", month: key }[q.group_by]
      const margin = seesMargin(p)
      const rows = (await tx.query<{ k: string; label: string; net: string; matched: string; cost: string; docs: string }>(
        // matched: the sales whose goods went out (a service in full), so a margin never sets an undelivered sale against no cost;
        // a credit note, with or without an invoice, takes back its sale and the cost it returned to stock. The same rule as the category reports.
        `WITH f AS (
           SELECT l.invoice_id AS inv, v0.customer_id AS cust, v0.branch_id AS br, v0.salesman_id AS sm, l.sku, v0.doc_date AS d, l.net, CASE WHEN l.stock THEN round(l.net * l.delivered_qty / l.qty, 2) ELSE l.net END AS matched, l.delivered_value AS cost FROM sales_invoice_line l JOIN sales_invoice v0 ON v0.company_id=l.company_id AND v0.id=l.invoice_id
            WHERE l.company_id=$1 AND NOT v0.opening AND v0.doc_date BETWEEN $2::date AND $3::date
           UNION ALL
           SELECT n.invoice_id, n.customer_id, COALESCE(v1.branch_id, n.branch_id), v1.salesman_id, cl.sku, n.doc_date, -cl.net, -CASE WHEN COALESCE(il.stock, ci.kind='stock') THEN round(cl.net * cl.returned_qty / cl.qty, 2) ELSE cl.net END, 0 FROM credit_note_line cl JOIN credit_note n ON n.company_id=cl.company_id AND n.id=cl.credit_id
            JOIN item ci ON ci.company_id=cl.company_id AND ci.sku=cl.sku LEFT JOIN sales_invoice v1 ON v1.company_id=n.company_id AND v1.id=n.invoice_id
            LEFT JOIN sales_invoice_line il ON il.company_id=cl.company_id AND il.invoice_id=n.invoice_id AND il.line_no=cl.invoice_line_no
            WHERE cl.company_id=$1 AND n.doc_date BETWEEN $2::date AND $3::date
           UNION ALL
           SELECT n.invoice_id, n.customer_id, COALESCE(v2.branch_id, n.branch_id), v2.salesman_id, m.sku, n.doc_date, 0, 0, -m.value FROM stock_move m JOIN credit_note n ON n.company_id=m.company_id AND n.id=m.doc_id
            LEFT JOIN sales_invoice v2 ON v2.company_id=n.company_id AND v2.id=n.invoice_id
            WHERE m.company_id=$1 AND m.doc_type='CN' AND n.doc_date BETWEEN $2::date AND $3::date)
         SELECT ${key} AS k, min(${label}) AS label, sum(f.net) AS net, sum(f.matched) AS matched, sum(f.cost) AS cost, count(DISTINCT f.inv) AS docs
           FROM f JOIN party c ON c.company_id=$1 AND c.id=f.cust
           JOIN branch b ON b.company_id=$1 AND b.id=f.br JOIN item i ON i.company_id=$1 AND i.sku=f.sku
           LEFT JOIN app_user u ON u.company_id=$1 AND u.id=f.sm
          WHERE ($4::text[] IS NULL OR f.br = ANY($4))
          GROUP BY 1 ORDER BY ${q.group_by === 'month' ? '1' : 'sum(f.net) DESC'}`, [p.companyId, from, to, br])).rows
      const total = rows.reduce((t, r) => t.plus(r.net), D(0))
      const top = q.group_by === 'month' ? rows : rows.slice(0, clampTop(q.top))
      const cols: Col[] = [{ key: 'name', label: q.group_by[0]!.toUpperCase() + q.group_by.slice(1), type: 'text' }, { key: 'net', label: 'Net sales (AED)', type: 'money' }, { key: 'invoices', label: 'Invoices', type: 'number' }, { key: 'share', label: 'Share', type: 'pct' }]
      if (margin) cols.push({ key: 'margin', label: 'Margin', type: 'pct' })
      return { ref, title: `Sales ${from} to ${to} by ${q.group_by}`, columns: cols,
        rows: top.map(r => ({ name: r.label, net: D(r.net).toFixed(2), invoices: Number(r.docs), share: total.isZero() ? null : D(r.net).div(total).times(100).toFixed(1),
          ...(margin ? { margin: D(r.cost).isZero() || D(r.matched).lte(0) ? null : D(r.matched).minus(r.cost).div(r.matched).times(100).toFixed(1) } : {}) })),
        totals: { net: f2(total), groups: String(rows.length) },
        notes: [`Before VAT, credit notes deducted${br ? `; only your branches` : ''}.`, ...(margin ? ['Margin counts only the sales whose goods went out, less returns.'] : []), ...(rows.length > top.length ? [`${rows.length - top.length} more not shown.`] : [])],
        report: { module: 'reports', page: 'sales-reports' } }
    }
    case 'purchases_summary': {
      const fin = can(p, 'finance', 'view')
      if (!fin && !can(p, 'procurement', 'view')) throw new NotAllowed('Your role cannot see purchases.')
      const q = z.object({ from: z.string(), to: z.string(), group_by: z.enum(PURCH_BY), top: z.number() }).parse(input)
      const [from, to] = period(q.from, q.to)
      const key = { supplier: 's.id', item: 'l.sku', branch: 'b.id', month: "to_char(h.doc_date,'YYYY-MM')" }[q.group_by]
      const label = { supplier: 's.name', item: "i.name || ' (' || l.sku || ')'", branch: 'b.name', month: key }[q.group_by]
      const [head, line, fk] = fin ? ['purchase_bill', 'purchase_bill_line', 'bill_id'] : ['purchase_order', 'purchase_order_line', 'po_id']
      const rows = (await tx.query<{ label: string; net: string; docs: string }>(
        `SELECT ${key} AS k, min(${label}) AS label, sum(l.net) AS net, count(DISTINCT h.id) AS docs
           FROM ${line} l JOIN ${head} h ON h.company_id=l.company_id AND h.id=l.${fk} JOIN party s ON s.company_id=h.company_id AND s.id=h.supplier_id
           JOIN branch b ON b.company_id=h.company_id AND b.id=h.branch_id LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
          WHERE l.company_id=$1 AND h.doc_date BETWEEN $2::date AND $3::date AND ($4::text[] IS NULL OR h.branch_id = ANY($4))
            ${fin ? 'AND NOT h.opening' : "AND h.status <> 'cancelled' AND h.status <> 'draft'"}
          GROUP BY 1 ORDER BY ${q.group_by === 'month' ? '1' : 'sum(l.net) DESC'}`, [p.companyId, from, to, br])).rows
      const total = rows.reduce((t, r) => t.plus(r.net), D(0))
      const top = q.group_by === 'month' ? rows : rows.slice(0, clampTop(q.top))
      return { ref, title: `${fin ? 'Supplier bills' : 'Purchase orders'} ${from} to ${to} by ${q.group_by}`,
        columns: [{ key: 'name', label: q.group_by[0]!.toUpperCase() + q.group_by.slice(1), type: 'text' }, { key: 'net', label: 'Net (AED)', type: 'money' }, { key: 'docs', label: fin ? 'Bills' : 'Orders', type: 'number' }],
        rows: top.map(r => ({ name: r.label, net: D(r.net).toFixed(2), docs: Number(r.docs) })), totals: { net: f2(total) },
        notes: [fin ? 'Supplier bills before VAT.' : 'Purchase orders placed, before VAT (your role does not see bills).'], report: fin ? { module: 'finance', page: 'purchase-register' } : { module: 'procurement', page: 'orders' } }
    }
    case 'receivables': {
      const q = z.object({ overdue_only: z.boolean(), top: z.number() }).parse(input)
      const r = await inject('/api/reports/receivables')
      if (r.status === 403) throw new NotAllowed(r.body?.message ?? 'Your role cannot see receivables.')
      if (r.status !== 200) throw new Error(r.body?.message ?? 'The receivables report failed.')
      type Cu = { name: string; baseEquivalent: string; d1_30: string; d31_60: string; d61_90: string; over90: string }
      const cs = (r.body.customers as Cu[]).map(c => ({ ...c, overdue: D(c.d1_30!).plus(c.d31_60!).plus(c.d61_90!).plus(c.over90!) }))
        .filter(c => !q.overdue_only || c.overdue.gt(0)).sort((a, b) => (q.overdue_only ? b.overdue.comparedTo(a.overdue) : D(b.baseEquivalent!).comparedTo(D(a.baseEquivalent!))))
      return { ref, title: q.overdue_only ? 'Overdue customer balances today' : 'Customer balances today',
        columns: [{ key: 'name', label: 'Customer', type: 'text' }, { key: 'total', label: 'Owed (AED)', type: 'money' }, { key: 'overdue', label: 'Overdue', type: 'money' }, { key: 'over90', label: 'Over 90 days', type: 'money' }],
        rows: cs.slice(0, clampTop(q.top)).map(c => ({ name: c.name!, total: c.baseEquivalent!, overdue: f2(c.overdue), over90: c.over90! })),
        totals: { total: r.body.totalBase, customers: String(cs.length) }, report: { module: 'reports', page: 'receivables-aging' } }
    }
    case 'payables': {
      const q = z.object({ top: z.number() }).parse(input)
      const r = await inject('/api/reports/payables')
      if (r.status === 403) throw new NotAllowed(r.body?.message ?? 'Your role cannot see payables.')
      if (r.status !== 200) throw new Error(r.body?.message ?? 'The payables report failed.')
      const ss = r.body.suppliers as Record<string, string>[]
      return { ref, title: 'Supplier balances today', columns: [{ key: 'name', label: 'Supplier', type: 'text' }, { key: 'total', label: 'Owed (AED)', type: 'money' }, { key: 'overdue', label: 'Overdue', type: 'money' }, { key: 'oldest', label: 'Oldest (days past due)', type: 'number' }],
        rows: ss.slice(0, clampTop(q.top)).map(s => ({ name: s.name!, total: s.total!, overdue: f2(D(s.d1_30!).plus(s.d31_60!).plus(s.d61_90!).plus(s.over90!).plus(s.due_today!)), oldest: Number(s.oldestDays) })),
        totals: { total: r.body.totals.total, suppliers: String(ss.length) }, report: { module: 'finance', page: 'payables-ageing' } }
    }
    case 'profit_and_loss': {
      const q = z.object({ from: z.string(), to: z.string() }).parse(input)
      const [from, to] = period(q.from, q.to)
      if (!can(p, 'finance', 'view')) throw new NotAllowed('Profit and loss is for Finance: your role cannot see it.')
      // a user limited to some branches sees one branch at a time, as on the report: here their first branch
      const branch = p.branches === 'all' ? '' : `&branch=${encodeURIComponent(p.branches[0] ?? '')}`
      const r = await inject(`/api/reports/profit-loss?from=${from}&to=${to}${branch}`)
      if (r.status === 403) throw new NotAllowed(r.body?.message ?? 'Your role cannot see profit and loss.')
      if (r.status !== 200) throw new Error(r.body?.message ?? 'The profit and loss report failed.')
      const b = r.body as { sections: { title: string; total: string }[]; grossProfit: string; grossMarginPct: number | null; netProfit: string }
      const sec = (t: string) => b.sections.find(x => x.title === t)?.total ?? '0.00'
      const lines: [string, string][] = [['Revenue', sec('Revenue')], ['Cost of sales', sec('Cost of sales')], ['Gross profit', b.grossProfit], ['Other income', sec('Other income')], ['Expenses', sec('Expenses')], ['Net profit', b.netProfit]]
      return { ref, title: `Profit and loss ${from} to ${to}${p.branches === 'all' ? '' : ' (your first branch)'}`, columns: [{ key: 'name', label: 'Line', type: 'text' }, { key: 'amount', label: 'AED', type: 'money' }],
        rows: lines.map(([name, amount]) => ({ name, amount })), totals: b.grossMarginPct != null ? { grossMarginPct: String(b.grossMarginPct) } : undefined,
        report: { module: 'finance', page: 'financial-statements' } }
    }
    case 'expenses': {
      if (!can(p, 'finance', 'view')) throw new NotAllowed('Expenses are for Finance: your role cannot see them.')
      const q = z.object({ from: z.string(), to: z.string(), group_by: z.enum(EXP_BY), top: z.number() }).parse(input)
      const [from, to] = period(q.from, q.to)
      const rows = (await tx.query<{ label: string; amount: string }>(
        `SELECT ${q.group_by === 'account' ? "a.code || ' ' || a.name" : "to_char(j.journal_date,'YYYY-MM')"} AS label, sum(l.debit - l.credit) AS amount
           FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND a.code = ANY($5) AND j.journal_date BETWEEN $2::date AND $3::date AND ($4::text[] IS NULL OR l.branch_id = ANY($4))
          GROUP BY 1 HAVING sum(l.debit - l.credit) <> 0 ORDER BY ${q.group_by === 'month' ? '1' : '2 DESC'}`, [p.companyId, from, to, br, await operatingExpenses(tx, p.companyId)])).rows
      const total = rows.reduce((t, r) => t.plus(r.amount), D(0))
      return { ref, title: `Expenses ${from} to ${to} by ${q.group_by}`, columns: [{ key: 'name', label: q.group_by === 'account' ? 'Account' : 'Month', type: 'text' }, { key: 'amount', label: 'AED', type: 'money' }],
        rows: (q.group_by === 'month' ? rows : rows.slice(0, clampTop(q.top))).map(r => ({ name: r.label, amount: D(r.amount).toFixed(2) })), totals: { total: f2(total) }, report: { module: 'finance', page: 'financial-statements' } }
    }
    case 'stock_on_hand': {
      if (!can(p, 'inventory', 'view')) throw new NotAllowed('Your role cannot see stock.')
      const q = z.object({ search: z.string().max(80), below_reorder_only: z.boolean(), top: z.number() }).parse(input)
      const cost = can(p, 'finance', 'view') || can(p, 'inventory', 'export')
      const like = q.search.trim() ? `%${q.search.trim().toLowerCase().replace(/[%_\\]/g, m => '\\' + m)}%` : null
      const rows = (await tx.query<{ sku: string; name: string; uom: string; onHand: string; available: string; reorder: string; value: string }>(
        `SELECT i.sku, i.name, i.uom, coalesce(sum(greatest(b.on_hand,0)),0) AS "onHand", ${availableTotal('b')} AS available, i.reorder_level AS reorder,
                round(coalesce(sum(b.on_hand),0) * coalesce(c.avg_cost, i.std_cost), 2) AS value
           FROM item i LEFT JOIN stock_balance b ON b.company_id=i.company_id AND b.sku=i.sku
             AND ($3::text[] IS NULL OR b.wh IN (SELECT w.id FROM warehouse w WHERE w.company_id=i.company_id AND w.branch_id = ANY($3)))
           LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku
          WHERE i.company_id=$1 AND i.active AND i.kind='stock' AND ($2::text IS NULL OR lower(i.name) LIKE $2 OR lower(i.sku) LIKE $2)
          GROUP BY i.sku, i.name, i.uom, i.reorder_level, c.avg_cost, i.std_cost
         HAVING NOT $4::boolean OR (i.reorder_level > 0 AND coalesce(sum(b.on_hand - ${committedAt('b')}),0) < i.reorder_level)
          ORDER BY ${cost ? '7 DESC' : '4 DESC'}, i.name LIMIT 200`, [p.companyId, like, br, q.below_reorder_only])).rows
      const cols: Col[] = [{ key: 'name', label: 'Item', type: 'text' }, { key: 'onHand', label: 'On hand', type: 'number' }, { key: 'available', label: 'Available', type: 'number' }, { key: 'reorder', label: 'Reorder level', type: 'number' }]
      if (cost) cols.push({ key: 'value', label: 'Value at cost (AED)', type: 'money' })
      return { ref, title: q.below_reorder_only ? 'Items below reorder level' : 'Stock on hand', columns: cols,
        rows: rows.slice(0, clampTop(q.top)).map(r => ({ name: `${r.name} (${r.sku})`, onHand: Number(D(r.onHand).toFixed(2)), available: Number(D(r.available).toFixed(2)), reorder: Number(D(r.reorder).toFixed(2)), ...(cost ? { value: D(r.value).toFixed(2) } : {}) })),
        totals: cost ? { value: f2(rows.reduce((t, r) => t.plus(r.value), D(0))), items: String(rows.length) } : { items: String(rows.length) },
        notes: [br ? 'Only your branches.' : 'All branches.'], report: { module: 'reports', page: q.below_reorder_only ? 'low-stock' : 'stock-valuation' } }
    }
    case 'smart_alerts': {
      const a = await smartAlerts(tx, p, on)
      return { ref, title: 'Smart alerts today', columns: [{ key: 'name', label: 'Alert', type: 'text' }, { key: 'detail', label: 'Detail', type: 'text' }, { key: 'amount', label: 'AED', type: 'money' }],
        rows: a.alerts.map(x => ({ name: x.title, detail: x.detail, amount: x.amount ?? null })), report: { module: 'reports', page: 'assist' } }
    }
    case 'leads_summary': {
      if (!opens(p, 'leads', 'crm')) throw new NotAllowed('Your role cannot see leads.')
      const q = z.object({ from: z.string(), to: z.string(), group_by: z.enum(LEADS_BY), top: z.number() }).parse(input), [from, to] = period(q.from, q.to)
      const key = { status: 'x.status', source: 'x.source', owner: 'x.owner', month: "to_char(x.created,'YYYY-MM')" }[q.group_by]
      const rows = (await tx.query<{ name: string; n: number; won: number }>(`SELECT ${key} AS name, count(*)::int AS n, count(*) FILTER (WHERE x.status='Converted')::int AS won FROM crm_lead x
          WHERE x.company_id=$1 AND x.merged_into IS NULL AND x.created BETWEEN $2::date AND $3::date${crmSql(p, 'x', 'crm_lead')} GROUP BY 1 ORDER BY ${q.group_by === 'month' ? '1' : '2 DESC, 1'}`, [p.companyId, from, to])).rows
      return { ref, title: `Leads ${from} to ${to} by ${q.group_by}`, columns: [{ key: 'name', label: q.group_by[0]!.toUpperCase() + q.group_by.slice(1), type: 'text' }, { key: 'leads', label: 'Leads', type: 'number' }, { key: 'converted', label: 'Converted', type: 'number' }, { key: 'rate', label: 'Conversion', type: 'pct' }],
        rows: rows.slice(0, clampTop(q.top)).map(r => ({ name: r.name, leads: r.n, converted: r.won, rate: (100 * r.won / r.n).toFixed(1) })), totals: { leads: String(rows.reduce((t, r) => t + r.n, 0)), converted: String(rows.reduce((t, r) => t + r.won, 0)) },
        notes: ['Only the leads your role may see.'], report: { module: 'crm', page: 'leads' } }
    }
    case 'deals_summary': {
      if (!opens(p, 'deals', 'crm')) throw new NotAllowed('Your role cannot see deals.')
      const q = z.object({ which: z.enum(['open', 'won', 'lost']), from: z.string(), to: z.string(), group_by: z.enum(DEALS_BY), top: z.number() }).parse(input), [from, to] = q.which === 'open' ? [on, on] : period(q.from, q.to)
      const closed = `COALESCE((SELECT max(g.at_date) FROM deal_stage_log g WHERE g.company_id=x.company_id AND g.deal_id=x.id AND g.stage=x.stage), x.created)`
      const key = { stage: 'COALESCE((SELECT s.label FROM crm_stage s WHERE s.company_id=x.company_id AND s.key=x.stage), x.stage)', owner: 'x.owner', customer: 'c.name', lost_reason: "COALESCE(NULLIF(x.lost_reason,''),'No reason')", month: `to_char(${q.which === 'open' ? 'x.expected_close' : closed},'YYYY-MM')` }[q.group_by]
      // a deal with items is worth its items, one without them its estimate, as on the pipeline
      const rows = (await tx.query<{ name: string; n: number; value: string }>(`SELECT ${key} AS name, count(*)::int AS n, sum(COALESCE((SELECT sum(l.qty * l.unit_price) FROM deal_line l WHERE l.company_id=x.company_id AND l.deal_id=x.id), x.amount, 0))::text AS value FROM deal x JOIN party c ON c.company_id=x.company_id AND c.id=x.customer_id
          WHERE x.company_id=$1 AND ${q.which === 'open' ? `x.stage NOT IN ('Won','Lost') AND $2::date IS NOT NULL AND $3::date IS NOT NULL` : `x.stage='${q.which === 'won' ? 'Won' : 'Lost'}' AND ${closed} BETWEEN $2::date AND $3::date`}${crmSql(p, 'x', 'deal')} GROUP BY 1 ORDER BY ${q.group_by === 'month' ? '1' : '3 DESC, 1'}`, [p.companyId, from, to])).rows
      return { ref, title: q.which === 'open' ? `Open deals today by ${q.group_by}` : `Deals ${q.which} ${from} to ${to} by ${q.group_by}`, columns: [{ key: 'name', label: (q.group_by[0]!.toUpperCase() + q.group_by.slice(1)).replace('_', ' '), type: 'text' }, { key: 'value', label: 'Value (AED)', type: 'money' }, { key: 'deals', label: 'Deals', type: 'number' }],
        rows: rows.slice(0, clampTop(q.top)).map(r => ({ name: r.name, value: D(r.value).toFixed(2), deals: r.n })), totals: { value: f2(rows.reduce((t, r) => t.plus(r.value), D(0))), deals: String(rows.reduce((t, r) => t + r.n, 0)) },
        notes: ['Before VAT. Only the deals your role may see.'], report: { module: 'crm', page: 'pipeline' } }
    }
    case 'complaints_summary': {
      if (!opens(p, 'tickets', 'crm')) throw new NotAllowed('Your role cannot see complaints.')
      const q = z.object({ from: z.string(), to: z.string(), group_by: z.enum(COMPLAINTS_BY), top: z.number() }).parse(input), [from, to] = period(q.from, q.to)
      const cats = new Map((await ticketSetup(tx, p.companyId)).categories.map(c => [c.id, c.label]))
      const key = { status: 'x.status', category: 'x.category', priority: 'x.priority', customer: 'c.name', owner: "COALESCE(u.name,'(nobody)')" }[q.group_by]
      const rows = (await tx.query<{ name: string; n: number; open: number }>(`SELECT ${key} AS name, count(*)::int AS n, count(*) FILTER (WHERE x.status IN ('New','In progress','Waiting'))::int AS open FROM crm_ticket x JOIN party c ON c.company_id=x.company_id AND c.id=x.customer_id LEFT JOIN app_user u ON u.company_id=x.company_id AND u.id=x.owner_id
          WHERE x.company_id=$1 AND x.status <> 'Cancelled' AND (x.opened_at AT TIME ZONE 'Asia/Dubai')::date BETWEEN $2::date AND $3::date${crmSql(p, 'x', 'crm_ticket')} GROUP BY 1 ORDER BY 2 DESC, 1`, [p.companyId, from, to])).rows
      return { ref, title: `Complaints ${from} to ${to} by ${q.group_by}`, columns: [{ key: 'name', label: q.group_by[0]!.toUpperCase() + q.group_by.slice(1), type: 'text' }, { key: 'complaints', label: 'Complaints', type: 'number' }, { key: 'open', label: 'Still open', type: 'number' }],
        rows: rows.slice(0, clampTop(q.top)).map(r => ({ name: q.group_by === 'category' ? cats.get(r.name) ?? r.name : r.name, complaints: r.n, open: r.open })), totals: { complaints: String(rows.reduce((t, r) => t + r.n, 0)), open: String(rows.reduce((t, r) => t + r.open, 0)) }, report: { module: 'crm', page: 'complaints' } }
    }
    case 'customer_suggestions': {
      if (!opens(p, 'sales-invoices', 'sales', 'finance') || !can(p, 'crm', 'view')) throw new NotAllowed('Your role cannot see customer suggestions.')
      if (!(await suggestionsOn(tx, p.companyId))) throw new NotAllowed('Suggestions are switched off. A sales manager can switch them on in CRM Settings.')
      const list = await customerSuggestions(tx, p, on), say = (s: typeof list[number]) => s.kind === 'quiet' ? `Usually buys every ${s.p.every} days; last bought ${s.p.since} days ago` : s.kind === 'repeat' ? `Due to buy again: ${s.items!.map(i => i.name).join(', ')}`
        : s.kind === 'drop' ? `Sales ${s.p.now} in the last ${s.p.days} days, ${s.p.before} in the ${s.p.days} before` : s.kind === 'margin' ? `Margin ${s.p.now}%, was ${s.p.before}%` : `${s.p.both} of ${s.p.of} other customers who buy ${s.p.with} also buy ${s.p.item}`
      return { ref, title: 'Customers to contact', columns: [{ key: 'name', label: 'Customer', type: 'text' }, { key: 'why', label: 'Why', type: 'text' }, { key: 'owner', label: 'Salesman', type: 'text' }],
        rows: list.slice(0, clampTop(z.object({ top: z.number() }).parse(input).top)).map(s => ({ name: s.name, why: say(s), owner: s.owner })), totals: { customers: String(list.length) }, report: { module: 'crm', page: 'my-work' } }
    }
  }
  throw new Error(`There is no tool called ${name}.`)
}

/* ---------------- one question ---------------- */

export interface AskAnswer {
  status: 'ok' | 'capped' | 'error' | 'refused'
  answer: string; data: ToolData | null; chart: 'bar' | 'line' | 'pie' | 'none'
  tools: string[]; tokens: { input: number; output: number }; usage: { used: number; cap: number; month: string }
}

const MAX_STEPS = 6
const system = (p: Principal, on: string, roleName: string, branches: string) => [
  'You answer questions about one company\'s books inside its ERP, PROfixs. The user is a member of staff.',
  `Today is ${on} (Asia/Dubai). Amounts are in AED. The user's role is ${roleName}; they work in ${branches}.`,
  'Use only the tools to get figures. Never invent, estimate or round figures beyond what a tool returned. Pick sensible dates: "last month" is the previous calendar month, "this year" starts on 1 January.',
  'If a tool says the role is not allowed, tell the user plainly that their role cannot see that, and do not try to work it out another way.',
  'Leads, deals, complaints and which customers to contact belong to the books too. If the question is about something else, say briefly that you can only answer questions about the books.',
  'Finish by calling show_answer exactly once: two to four short sentences in plain words, then the ref of the tool result to show as a table, and a chart type (bar for rankings, line for months, pie for shares, none for a single figure).',
].join('\n')

export async function ask(opts: {
  withTx: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>; p: Principal; question: string; on: string; roleName: string; branchNames: string
  settings: AiSettingsRow; apiKey: string; usedSoFar: number
  inject: (url: string) => Promise<{ status: number; body: any }>
}): Promise<Omit<AskAnswer, 'usage'>> {
  const { p, question, on, settings, apiKey } = opts
  const client = new Anthropic({ apiKey, authToken: null, maxRetries: 1, timeout: 60_000 })
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: question }]
  const data = new Map<string, ToolData>()
  const tools: string[] = []
  let input = 0, output = 0, n = 0
  const fallback = settings.model !== 'claude-haiku-5-5'
  for (let step = 0; step < MAX_STEPS; step++) {
    // the cap holds within a question too: stop before a call that would start past it
    if (opts.usedSoFar + input + output >= settings.monthlyTokenCap) return { status: 'capped', answer: 'The company\'s monthly AI allowance ran out while answering. An administrator can raise the cap in Settings.', data: null, chart: 'none', tools, tokens: { input, output } }
    const res = await client.beta.messages.create({
      model: settings.model, max_tokens: 4096, system: system(p, on, opts.roleName, opts.branchNames), tools: can(p, 'crm', 'view') ? TOOLS : TOOLS.filter(t => !CRM_TOOLS.has(t.name)), tool_choice: { type: 'auto' },
      output_config: { effort: 'low' }, messages,
      ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    })
    input += res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0); output += res.usage.output_tokens
    if (res.stop_reason === 'refusal') return { status: 'refused', answer: 'This question cannot be answered here. Try asking about sales, customers, suppliers, stock or the accounts.', data: null, chart: 'none', tools, tokens: { input, output } }
    const uses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
    const final = uses.find(u => u.name === 'show_answer')
    if (final) {
      const a = z.object({ answer: z.string(), data_ref: z.string(), chart: z.enum(['bar', 'line', 'pie', 'none']) }).safeParse(final.input)
      if (a.success) {
        const d = data.get(a.data.data_ref) ?? (data.size === 1 ? [...data.values()][0]! : null)
        return { status: 'ok', answer: a.data.answer.trim(), data: d, chart: d ? a.data.chart : 'none', tools, tokens: { input, output } }
      }
    }
    if (!uses.length || res.stop_reason !== 'tool_use') {
      const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map(b => b.text).join('\n').trim()
      const last = [...data.values()].pop() ?? null
      return { status: 'ok', answer: text || 'No answer came back. Try asking in another way.', data: last, chart: last ? 'bar' : 'none', tools, tokens: { input, output } }
    }
    messages.push({ role: 'assistant', content: res.content })
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
    for (const u of uses) {
      if (u.name === 'show_answer') { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'The answer was not in the right shape. Call show_answer again with answer, data_ref and chart.', is_error: true }); continue }
      const ref = `t${++n}`
      tools.push(u.name)
      try {
        const d = await opts.withTx(tx => runTool(tx, p, u.name, (u.input ?? {}) as Record<string, unknown>, ref, opts.inject, on))
        data.set(ref, d)
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(d) })
      } catch (e) {
        const msg = e instanceof NotAllowed ? `Not allowed: ${e.message}` : e instanceof z.ZodError ? `Invalid input: ${e.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}` : `Failed: ${(e as Error).message}`
        results.push({ type: 'tool_result', tool_use_id: u.id, content: msg, is_error: true })
      }
    }
    messages.push({ role: 'user', content: results })
  }
  const last = [...data.values()].pop() ?? null
  return { status: 'ok', answer: 'Here is what I found.', data: last, chart: last ? 'bar' : 'none', tools, tokens: { input, output } }
}

/** A short, safe message for an AI service failure: never the key or the raw request. */
export function aiErrorText(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'The AI service did not accept the API key. An administrator can check it in Settings.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'The API key is not allowed to use this model. An administrator can check it in Settings.'
  if (e instanceof Anthropic.RateLimitError) return 'The AI service is busy. Try again in a minute.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach the AI service. Try again in a minute.'
  if (e instanceof Anthropic.APIError) return `The AI service could not answer (error ${e.status ?? ''}). Try again in a minute.`
  return 'Something went wrong while answering. Try again in a minute.'
}

export type InjectApp = Pick<FastifyInstance, 'inject'>
