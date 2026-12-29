import { versionDeleted } from './quoteversions.js'
import { unlinkSources } from '../buyshort.js'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { canBranch, forbidden, notFound, conflict, badRequest, can, type Principal } from '../access.js'
import { changedSince, evenStockAccounts, netOn } from '../itemLedger.js'
import { LEDGER_RULES } from '../itemLedgerKinds.js'
import { me } from '../app.js'
import { D, r2, r4, Decimal } from '../money.js'
import { nextDocNo } from '../numbering.js'
import { verifyPassword } from '../password.js'
import * as proc from '../process/engine.js'
import type { Flow } from '../process/model.js'
import { today, refreshFifoAverage, valuationOf, valuationName } from '../stock.js'

/*
 * BRD 20 Dec, BR-106: the Owner deletes a whole transaction chain.
 *
 * GET  /chain-delete/:type/:id           the whole chain this document belongs to, in order (number, date, amount, status)
 * POST /chain-delete/:type/:id/preview   { ids }: what goes (each ticked document and every later one made from it), what
 *                                        would stop it, and what changes: stock per item and store, customer and supplier
 *                                        balances, the ledger and VAT
 * POST /chain-delete/:type/:id           { ids, reason, password }: deletes them, last first, all or nothing
 * GET  /deleted-documents                Settings › Deleted documents: every deletion, who, when, why, each document
 *
 * Only the Owner. Nothing is wiped: a deleted document, its lines, ledger entries and stock moves are hidden by row
 * security (migration 145), and the stock and cost they moved are put back, so every report reads as if they had never
 * been posted. Numbers are not reused. Refused when the books are closed for a date in the chain, when a VAT return that
 * holds one is filed (Q4: yes), when a bank reconciliation has ticked one of its entries, or when the chain holds
 * something that cannot simply be taken back yet (returns, advances, landed costs, serial numbers, packages, pick lists).
 */

export type DocType = 'enquiry' | 'quotation' | 'deal' | 'sales_order' | 'delivery_note' | 'sales_invoice' | 'delivery_receipt' | 'customer_receipt' | 'credit_note'
  | 'material_request' | 'rfq' | 'purchase_order' | 'goods_receipt' | 'purchase_bill' | 'supplier_payment' | 'purchase_return'
interface Spec { table: string; label: string; rank: number; posted: boolean; supported: boolean; party: string | null; date: string; amount: string; status: string; currency?: boolean }
const paidStatus = `CASE WHEN x.paid >= x.total AND x.total > 0 THEN 'paid' WHEN x.paid > 0 THEN 'part paid' ELSE 'unpaid' END`
export const SPECS: Record<DocType, Spec> = {
  enquiry: { table: 'enquiry', label: 'Enquiry', rank: 1, posted: false, supported: true, party: 'customer_id', date: 'x.doc_date', amount: 'NULL', status: 'x.status' },
  deal: { table: 'deal', label: 'Deal', rank: 1, posted: false, supported: true, party: 'customer_id', date: 'x.created', amount: 'x.amount', status: 'x.stage' },
  quotation: { table: 'quotation', label: 'Quotation', rank: 2, posted: false, supported: true, party: 'customer_id', date: 'x.doc_date', amount: 'x.total', status: 'x.status', currency: true },
  sales_order: { table: 'sales_order', label: 'Sales order', rank: 3, posted: false, supported: true, party: 'customer_id', date: 'x.doc_date', amount: 'x.total', status: 'x.status', currency: true },
  delivery_note: { table: 'delivery_note', label: 'Delivery note', rank: 4, posted: true, supported: true, party: 'customer_id', date: 'x.doc_date',
    amount: '(SELECT sum(l.value) FROM delivery_note_line l WHERE l.company_id=x.company_id AND l.delivery_id=x.id)', status: `'posted'` },
  sales_invoice: { table: 'sales_invoice', label: 'Sales invoice', rank: 5, posted: true, supported: true, party: 'customer_id', date: 'x.doc_date', amount: 'x.total', status: paidStatus, currency: true },
  delivery_receipt: { table: 'delivery_receipt', label: 'Delivery receipt', rank: 6, posted: false, supported: true, party: 'customer_id', date: 'x.doc_date', amount: 'NULL', status: `'received'` },
  customer_receipt: { table: 'customer_receipt', label: 'Customer receipt', rank: 7, posted: true, supported: true, party: 'customer_id', date: 'x.doc_date', amount: 'x.amount', status: `'posted'`, currency: true },
  credit_note: { table: 'credit_note', label: 'Credit note', rank: 8, posted: true, supported: false, party: 'customer_id', date: 'x.doc_date', amount: 'x.total', status: `'posted'`, currency: true },
  material_request: { table: 'material_request', label: 'Material request', rank: 1, posted: false, supported: true, party: null, date: 'x.doc_date', amount: 'NULL', status: 'x.status' },
  rfq: { table: 'rfq', label: 'Request for quotation', rank: 2, posted: false, supported: true, party: null, date: 'x.doc_date', amount: 'NULL', status: 'x.status' },
  purchase_order: { table: 'purchase_order', label: 'Purchase order', rank: 3, posted: false, supported: true, party: 'supplier_id', date: 'x.doc_date', amount: 'x.total', status: 'x.status', currency: true },
  goods_receipt: { table: 'goods_receipt', label: 'Goods receipt', rank: 4, posted: true, supported: true, party: 'supplier_id', date: 'x.doc_date',
    amount: '(SELECT sum(l.value) FROM goods_receipt_line l WHERE l.company_id=x.company_id AND l.receipt_id=x.id)', status: `'posted'` },
  purchase_bill: { table: 'purchase_bill', label: 'Purchase bill', rank: 5, posted: true, supported: true, party: 'supplier_id', date: 'x.doc_date', amount: 'x.total', status: paidStatus, currency: true },
  supplier_payment: { table: 'supplier_payment', label: 'Supplier payment', rank: 6, posted: true, supported: true, party: 'supplier_id', date: 'x.doc_date', amount: 'x.amount', status: `'posted'`, currency: true },
  purchase_return: { table: 'purchase_return', label: 'Purchase return', rank: 7, posted: true, supported: false, party: 'supplier_id', date: 'x.doc_date', amount: 'x.total', status: `'posted'`, currency: true },
}
export const CHAIN_TYPES = Object.keys(SPECS) as DocType[]
export const isType = (t: string): t is DocType => t in SPECS

/** One link: the documents of `to` made from (children) or made into (parents) a document of `from`. $1 company, $2 id. */
type Link = { from: DocType; to: DocType; sql: string }
export const CHILDREN: Link[] = [
  { from: 'enquiry', to: 'quotation', sql: `SELECT quote_id AS id FROM enquiry WHERE company_id=$1 AND id=$2 AND quote_id IS NOT NULL` },
  { from: 'quotation', to: 'sales_order', sql: `SELECT id FROM sales_order WHERE company_id=$1 AND quotation_id=$2 UNION SELECT merged_into_so FROM quotation WHERE company_id=$1 AND id=$2 AND merged_into_so IS NOT NULL` },
  { from: 'deal', to: 'sales_order', sql: `SELECT so_id AS id FROM deal WHERE company_id=$1 AND id=$2 AND so_id IS NOT NULL` },
  { from: 'sales_order', to: 'delivery_note', sql: `SELECT d.id FROM delivery_note d WHERE d.company_id=$1 AND (d.so_id=$2 OR EXISTS (SELECT 1 FROM delivery_note_line l WHERE l.company_id=d.company_id AND l.delivery_id=d.id AND l.so_id=$2))` },
  { from: 'sales_order', to: 'sales_invoice', sql: `SELECT v.id FROM sales_invoice v WHERE v.company_id=$1 AND (v.so_id=$2 OR EXISTS (SELECT 1 FROM sales_invoice_line l WHERE l.company_id=v.company_id AND l.invoice_id=v.id AND l.so_id=$2))` },
  { from: 'delivery_note', to: 'sales_invoice', sql: `SELECT DISTINCT invoice_id AS id FROM delivery_invoice WHERE company_id=$1 AND delivery_id=$2` },
  { from: 'sales_invoice', to: 'delivery_note', sql: `SELECT id FROM delivery_note WHERE company_id=$1 AND invoice_id=$2` },
  { from: 'sales_invoice', to: 'delivery_receipt', sql: `SELECT id FROM delivery_receipt WHERE company_id=$1 AND invoice_id=$2` },
  { from: 'sales_invoice', to: 'customer_receipt', sql: `SELECT DISTINCT receipt_id AS id FROM customer_receipt_allocation WHERE company_id=$1 AND invoice_id=$2` },
  { from: 'sales_invoice', to: 'credit_note', sql: `SELECT id FROM credit_note WHERE company_id=$1 AND invoice_id=$2` },
  { from: 'material_request', to: 'rfq', sql: `SELECT id FROM rfq WHERE company_id=$1 AND mr_id=$2` },
  { from: 'rfq', to: 'purchase_order', sql: `SELECT po_id AS id FROM rfq WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL` },
  { from: 'purchase_order', to: 'goods_receipt', sql: `SELECT g.id FROM goods_receipt g WHERE g.company_id=$1 AND (g.po_id=$2 OR EXISTS (SELECT 1 FROM goods_receipt_line l WHERE l.company_id=g.company_id AND l.receipt_id=g.id AND l.po_id=$2))` },
  { from: 'purchase_order', to: 'purchase_bill', sql: `SELECT b.id FROM purchase_bill b WHERE b.company_id=$1 AND (b.po_id=$2 OR EXISTS (SELECT 1 FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id AND l.po_id=$2))` },
  { from: 'purchase_order', to: 'purchase_return', sql: `SELECT id FROM purchase_return WHERE company_id=$1 AND po_id=$2` },
  { from: 'goods_receipt', to: 'purchase_bill', sql: `SELECT bill_id AS id FROM goods_receipt_billed WHERE company_id=$1 AND receipt_id=$2 UNION SELECT bill_id FROM purchase_bill_line WHERE company_id=$1 AND receipt_id=$2` },
  { from: 'purchase_bill', to: 'supplier_payment', sql: `SELECT DISTINCT payment_id AS id FROM supplier_payment_allocation WHERE company_id=$1 AND bill_id=$2` },
  { from: 'purchase_bill', to: 'purchase_return', sql: `SELECT id FROM purchase_return WHERE company_id=$1 AND bill_id=$2` },
]
export const PARENTS: Link[] = [
  { from: 'quotation', to: 'enquiry', sql: `SELECT id FROM enquiry WHERE company_id=$1 AND quote_id=$2` },
  { from: 'sales_order', to: 'quotation', sql: `SELECT quotation_id AS id FROM sales_order WHERE company_id=$1 AND id=$2 AND quotation_id IS NOT NULL UNION SELECT id FROM quotation WHERE company_id=$1 AND merged_into_so=$2` },
  { from: 'sales_order', to: 'deal', sql: `SELECT id FROM deal WHERE company_id=$1 AND so_id=$2` },
  { from: 'delivery_note', to: 'sales_order', sql: `SELECT so_id AS id FROM delivery_note WHERE company_id=$1 AND id=$2 AND so_id IS NOT NULL UNION SELECT so_id FROM delivery_note_line WHERE company_id=$1 AND delivery_id=$2 AND so_id IS NOT NULL` },
  { from: 'delivery_note', to: 'sales_invoice', sql: `SELECT invoice_id AS id FROM delivery_note WHERE company_id=$1 AND id=$2 AND invoice_id IS NOT NULL` },
  { from: 'sales_invoice', to: 'sales_order', sql: `SELECT so_id AS id FROM sales_invoice WHERE company_id=$1 AND id=$2 AND so_id IS NOT NULL UNION SELECT so_id FROM sales_invoice_line WHERE company_id=$1 AND invoice_id=$2 AND so_id IS NOT NULL` },
  { from: 'sales_invoice', to: 'delivery_note', sql: `SELECT DISTINCT delivery_id AS id FROM delivery_invoice WHERE company_id=$1 AND invoice_id=$2` },
  { from: 'delivery_receipt', to: 'sales_invoice', sql: `SELECT invoice_id AS id FROM delivery_receipt WHERE company_id=$1 AND id=$2` },
  { from: 'customer_receipt', to: 'sales_invoice', sql: `SELECT DISTINCT invoice_id AS id FROM customer_receipt_allocation WHERE company_id=$1 AND receipt_id=$2` },
  { from: 'credit_note', to: 'sales_invoice', sql: `SELECT invoice_id AS id FROM credit_note WHERE company_id=$1 AND id=$2 AND invoice_id IS NOT NULL` },
  { from: 'rfq', to: 'material_request', sql: `SELECT mr_id AS id FROM rfq WHERE company_id=$1 AND id=$2 AND mr_id IS NOT NULL` },
  { from: 'purchase_order', to: 'rfq', sql: `SELECT id FROM rfq WHERE company_id=$1 AND po_id=$2` },
  { from: 'goods_receipt', to: 'purchase_order', sql: `SELECT po_id AS id FROM goods_receipt WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL UNION SELECT po_id FROM goods_receipt_line WHERE company_id=$1 AND receipt_id=$2 AND po_id IS NOT NULL` },
  { from: 'purchase_bill', to: 'purchase_order', sql: `SELECT po_id AS id FROM purchase_bill WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL UNION SELECT po_id FROM purchase_bill_line WHERE company_id=$1 AND bill_id=$2 AND po_id IS NOT NULL` },
  { from: 'purchase_bill', to: 'goods_receipt', sql: `SELECT receipt_id AS id FROM goods_receipt_billed WHERE company_id=$1 AND bill_id=$2 UNION SELECT receipt_id FROM purchase_bill_line WHERE company_id=$1 AND bill_id=$2 AND receipt_id IS NOT NULL` },
  { from: 'supplier_payment', to: 'purchase_bill', sql: `SELECT DISTINCT bill_id AS id FROM supplier_payment_allocation WHERE company_id=$1 AND payment_id=$2` },
  { from: 'purchase_return', to: 'purchase_order', sql: `SELECT po_id AS id FROM purchase_return WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL` },
  { from: 'purchase_return', to: 'purchase_bill', sql: `SELECT bill_id AS id FROM purchase_return WHERE company_id=$1 AND id=$2 AND bill_id IS NOT NULL` },
]
const MAX_DOCS = 80

export interface ChainDoc { type: DocType; id: string; label: string; no: string; date: string; amount: string | null; currency: string | null; status: string; party: string | null
  rank: number; posted: boolean; supported: boolean; children: string[] }
export interface Problem { text: string; no?: string }
export interface Impact {
  stock: { sku: string; name: string; wh: string; whName: string; qty: string }[]
  parties: { id: string; name: string; kind: 'customer' | 'supplier'; change: string }[]
  ledger: { entries: number; debit: string }
  vat: { out: string; in: string }
}

export async function loadDoc(tx: Tx, companyId: string, type: DocType, id: string): Promise<Omit<ChainDoc, 'children'> | null> {
  const s = SPECS[type]
  const r = (await tx.query<{ no: string; date: string; amount: string | null; status: string; party: string | null; currency: string | null }>(
    `SELECT x.doc_no AS no, to_char(${s.date}, 'YYYY-MM-DD') AS date, (${s.amount})::text AS amount, (${s.status})::text AS status,
            ${s.party ? `(SELECT p.name FROM party p WHERE p.company_id=x.company_id AND p.id=x.${s.party})` : 'NULL'} AS party,
            ${s.currency ? 'x.currency' : 'NULL'} AS currency
       FROM ${s.table} x WHERE x.company_id=$1 AND x.id=$2`, [companyId, id])).rows[0]
  if (!r) return null
  return { type, id, label: s.label, no: r.no, date: r.date, amount: r.amount == null ? null : r2(r.amount).toFixed(2), currency: r.currency, status: r.status, party: r.party,
    rank: s.rank, posted: s.posted, supported: s.supported }
}

/** Every document linked to this one, both ways, in order: earliest stage first, then date and number. */
export async function chainOf(tx: Tx, companyId: string, type: DocType, id: string): Promise<ChainDoc[]> {
  const start = await loadDoc(tx, companyId, type, id)
  if (!start) throw notFound(SPECS[type].label)
  const docs = new Map<string, ChainDoc>([[id, { ...start, children: [] }]])
  const queue: { type: DocType; id: string }[] = [{ type, id }]
  const add = async (t: DocType, x: string) => {
    if (docs.has(x)) return docs.get(x)!
    if (docs.size >= MAX_DOCS) throw conflict(`This chain links more than ${MAX_DOCS} documents, too many to delete in one step. Delete the later ones first.`)
    const d = await loadDoc(tx, companyId, t, x)
    if (!d) return null
    const c = { ...d, children: [] }
    docs.set(x, c)
    queue.push({ type: t, id: x })
    return c
  }
  while (queue.length) {
    const n = queue.shift()!
    const me = docs.get(n.id)!
    for (const l of CHILDREN.filter(x => x.from === n.type)) {
      for (const r of (await tx.query<{ id: string }>(l.sql, [companyId, n.id])).rows) {
        if (!r.id) continue
        const c = await add(l.to, r.id)
        if (c && !me.children.includes(c.id)) me.children.push(c.id)
      }
    }
    for (const l of PARENTS.filter(x => x.from === n.type)) {
      for (const r of (await tx.query<{ id: string }>(l.sql, [companyId, n.id])).rows) {
        if (!r.id) continue
        const par = await add(l.to, r.id)
        if (par && !par.children.includes(me.id)) par.children.push(me.id)
      }
    }
  }
  return [...docs.values()].sort((a, b) => a.rank - b.rank || a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
}

/** The ticked documents and every later one made from them. */
export function closure(chain: ChainDoc[], ids: string[]): ChainDoc[] {
  const by = new Map(chain.map(d => [d.id, d]))
  const out = new Set<string>()
  const walk = (x: string) => { if (out.has(x) || !by.has(x)) return; out.add(x); for (const c of by.get(x)!.children) walk(c) }
  for (const x of ids) walk(x)
  return chain.filter(d => out.has(d.id))
}

interface Move { id: string; move_date: string; sku: string; wh: string; kind: string; qty_in: string; qty_out: string; unit_cost: string; value: string; doc_type: string; doc_id: string; doc_no: string; batch_no: string | null }
/** Kinds of stock move that change the company's own quantity and cost (a transfer only moves it between stores). */
const COMPANY_KINDS = new Set(['opening', 'receipt', 'issue', 'return_in', 'return_out', 'adjust_in', 'adjust_out'])

export interface Plan { chain: ChainDoc[]; sel: ChainDoc[]; problems: Problem[]; impact: Impact; journals: { id: string; date: string }[]; moves: Move[] }

async function plan(tx: Tx, p: Principal, type: DocType, id: string, ids: string[]): Promise<Plan> {
  const chain = await chainOf(tx, p.companyId, type, id)
  const unknown = ids.filter(x => !chain.some(d => d.id === x))
  if (unknown.length) throw badRequest('Tick only documents of this chain.')
  const sel = closure(chain, ids)
  if (!sel.length) throw badRequest('Tick at least one document to delete.')
  const selIds = sel.map(d => d.id)
  const keep = new Set(chain.filter(d => !selIds.includes(d.id)).map(d => d.id))
  const problems: Problem[] = []
  const q = async <R extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await tx.query<R>(sql, [p.companyId, selIds, ...args])).rows
  const name = (x: string) => { const d = chain.find(c => c.id === x); return d ? `${d.label} ${d.no}` : x }

  for (const d of sel) if (!d.supported) problems.push({ no: d.no, text: `${d.label} ${d.no} is a return. Returns are not deleted with a chain yet: reverse the return on its own screen first, or leave it and the documents before it.` })

  // the ledger entries the chosen documents posted
  const journals = await q<{ id: string; date: string; source_id: string }>(`SELECT id, to_char(journal_date,'YYYY-MM-DD') AS date, source_id FROM journal WHERE company_id=$1 AND source_id = ANY($2)`)
  const jIds = journals.map(j => j.id)
  // books closed, VAT returns filed (Q4: refused), bank reconciliation
  const closed = (await tx.query<{ c: string | null }>(`SELECT to_char(books_closed_through,'YYYY-MM-DD') AS c FROM company WHERE id=$1`, [p.companyId])).rows[0]?.c
  if (closed) for (const d of sel.filter(x => x.posted && x.date <= closed)) problems.push({ no: d.no, text: `The books are closed through ${closed}, and ${d.label} ${d.no} is dated ${d.date}. Ask Finance to reopen the period first.` })
  if (jIds.length) {
    const vr = await tx.query<{ doc_no: string; label: string; source_id: string }>(
      `SELECT DISTINCT v.doc_no, v.label, j.source_id FROM journal j JOIN vat_return v ON v.company_id=j.company_id AND v.filed_on IS NOT NULL AND j.journal_date BETWEEN v.period_from AND v.period_to
        WHERE j.company_id=$1 AND j.id = ANY($2)`, [p.companyId, jIds])
    for (const v of vr.rows) problems.push({ no: v.doc_no, text: `${name(v.source_id)} is in VAT return ${v.doc_no} (${v.label}), which is filed. A document in a filed VAT return cannot be deleted.` })
    const rec = await tx.query<{ source_id: string }>(`SELECT DISTINCT j.source_id FROM journal j WHERE j.company_id=$1 AND j.id = ANY($2)
        AND (EXISTS (SELECT 1 FROM bank_rec_cleared c WHERE c.company_id=j.company_id AND c.entry_key=j.id) OR EXISTS (SELECT 1 FROM bank_feed_line f WHERE f.company_id=j.company_id AND f.matched_key=j.id))`, [p.companyId, jIds])
    for (const r of rec.rows) problems.push({ text: `${name(r.source_id)} is ticked on a bank reconciliation or matched to a bank statement line. Untick it there first.` })
  }
  // report step 3B: an invoice or credit note handed to the ASP as an e-invoice (not a test send) cannot be withdrawn or
  // changed on the same number: the FTA already has it. It is corrected with a credit note. (Also stops an amend.)
  for (const r of await q<{ doc_id: string; status: string }>(`SELECT doc_id, status FROM einv_doc WHERE company_id=$1 AND doc_id = ANY($2) AND NOT test AND status IN ('queued','sent','accepted')`))
    problems.push({ no: chain.find(c => c.id === r.doc_id)?.no, text: `${name(r.doc_id)} was ${r.status === 'queued' ? 'handed' : r.status} to the ASP as an e-invoice. A sent e-invoice cannot be deleted or changed: issue a credit note instead.` })
  // money held on account, set-offs, advances applied
  for (const r of await q<{ doc_no: string; advance: string }>(`SELECT doc_no, advance FROM customer_receipt WHERE company_id=$1 AND id = ANY($2) AND advance > 0
                                                               UNION ALL SELECT doc_no, advance FROM supplier_payment WHERE company_id=$1 AND id = ANY($2) AND advance > 0`))
    problems.push({ no: r.doc_no, text: `${r.doc_no} left ${r2(r.advance).toFixed(2)} on account as an advance. A chain with an advance is not deleted: refund or apply the advance on its own screen.` })
  for (const r of await q<{ doc_no: string; doc_id: string }>(`SELECT x.doc_no, x.doc_id FROM advance_application x WHERE x.company_id=$1 AND x.doc_id = ANY($2) AND x.reverses IS NULL
      AND x.amount + COALESCE((SELECT sum(r.amount) FROM advance_application r WHERE r.company_id=x.company_id AND r.reverses=x.id), 0) > 0`))
    problems.push({ no: r.doc_no, text: `An advance was applied to ${name(r.doc_id)} (${r.doc_no}).` })
  for (const r of await q<{ id: string }>(`SELECT invoice_id AS id FROM contra_invoice WHERE company_id=$1 AND invoice_id = ANY($2) UNION SELECT bill_id FROM contra_bill WHERE company_id=$1 AND bill_id = ANY($2)`))
    problems.push({ text: `${name(r.id)} was set off in a contra (customer against supplier).` })
  for (const r of await q<{ doc_no: string }>(`SELECT doc_no FROM sales_invoice WHERE company_id=$1 AND id = ANY($2) AND opening UNION ALL SELECT doc_no FROM purchase_bill WHERE company_id=$1 AND id = ANY($2) AND opening`))
    problems.push({ no: r.doc_no, text: `${r.doc_no} is an opening balance. Opening balances are corrected on Opening balances.` })
  // a return request waiting for approval on one of these (21 Dec): posting it later would credit a document that is gone
  for (const r of (await tx.query<{ doc_no: string; payload: string }>(`SELECT doc_no, payload::text AS payload FROM return_request WHERE company_id=$1 AND status='draft'`, [p.companyId])).rows) {
    const on = sel.find(d => r.payload.includes(`"${d.id}"`))
    if (on) problems.push({ no: r.doc_no, text: `Return request ${r.doc_no} on ${on.label} ${on.no} is waiting for approval. Approve or cancel it first.` })
  }
  // documents made from these that are not in a chain
  for (const r of await q<{ doc_no: string }>(`SELECT doc_no FROM package WHERE company_id=$1 AND (delivery_id = ANY($2) OR invoice_id = ANY($2))`))
    problems.push({ no: r.doc_no, text: `Package ${r.doc_no} was packed for it. Delete the package first.` })
  for (const r of await q<{ doc_no: string }>(`SELECT DISTINCT k.doc_no FROM pick_list_line l JOIN pick_list k ON k.company_id=l.company_id AND k.id=l.pick_id WHERE l.company_id=$1 AND (l.so_id = ANY($2) OR l.invoice_id = ANY($2))`))
    problems.push({ no: r.doc_no, text: `Pick list ${r.doc_no} was made for it. Delete the pick list first.` })
  for (const r of await q<{ doc_no: string }>(`SELECT doc_no FROM landed_voucher WHERE company_id=$1 AND (receipt_id = ANY($2) OR po_id = ANY($2) OR charge_bill_id = ANY($2))`))
    problems.push({ no: r.doc_no, text: `Landed cost voucher ${r.doc_no} is on it. Landed costs are not deleted with a chain.` })
  for (const r of await q<{ doc_no: string }>(`SELECT doc_no FROM purchase_bill WHERE company_id=$1 AND (landed_for = ANY($2) OR (id = ANY($2) AND landed_for IS NOT NULL))
                                              UNION SELECT b.doc_no FROM landed_cost_alloc a JOIN purchase_bill b ON b.company_id=a.company_id AND b.id=a.bill_id WHERE a.company_id=$1 AND a.bill_id = ANY($2)`))
    problems.push({ no: r.doc_no, text: `${r.doc_no} carries landed costs (freight, duty). Landed costs are not deleted with a chain.` })
  for (const r of await q<{ doc_no: string }>(`SELECT doc_no FROM material_request WHERE company_id=$1 AND id = ANY($2) AND cardinality(COALESCE(transfer_ids, '{}')) > 0`))
    problems.push({ no: r.doc_no, text: `Transfers were raised from material request ${r.doc_no}. Delete them first.` })

  // stock: what goes back in or comes out of each store, and whether it can
  const moves = await q<Move & Record<string, unknown>>(`SELECT id::text, to_char(move_date,'YYYY-MM-DD') AS move_date, sku, wh, kind, qty_in, qty_out, unit_cost, value, doc_type, doc_id, doc_no, batch_no
                                                       FROM stock_move WHERE company_id=$1 AND doc_id = ANY($2) ORDER BY id`)
  const val = await valuationOf(tx, p.companyId)
  if (val.from && moves.some(m => m.move_date < val.from!)) problems.push({ text: `Stock in this chain moved before ${val.from}, when the valuation method changed to ${valuationName(val.method)}. Those costs are closed.` })
  const skus = [...new Set(moves.map(m => m.sku))]
  const serial = skus.length ? (await tx.query<{ sku: string }>(`SELECT sku FROM item WHERE company_id=$1 AND sku = ANY($2) AND serial_tracked`, [p.companyId, skus])).rows : []
  for (const s of serial) problems.push({ text: `${s.sku} is tracked by serial number. Chains with serial-numbered items are not deleted: return them instead.` })
  const net = new Map<string, { sku: string; wh: string; qty: Decimal }>()
  for (const m of moves) {
    const k = `${m.sku}|${m.wh}`
    const x = net.get(k) ?? { sku: m.sku, wh: m.wh, qty: D(0) }
    x.qty = x.qty.plus(m.qty_out).minus(m.qty_in)
    net.set(k, x)
  }
  const names = skus.length ? new Map((await tx.query<{ sku: string; name: string }>('SELECT sku, name FROM item WHERE company_id=$1 AND sku = ANY($2)', [p.companyId, skus])).rows.map(r => [r.sku, r.name])) : new Map<string, string>()
  const whs = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM warehouse WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
  for (const x of net.values()) {
    if (x.qty.gte(0)) continue
    const b = (await tx.query<{ on_hand: string; reserved: string }>('SELECT on_hand, reserved FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3', [p.companyId, x.sku, x.wh])).rows[0]
    const free = D(b?.on_hand ?? 0).minus(b?.reserved ?? 0)
    if (free.plus(x.qty).lt(0))
      problems.push({ text: `${x.sku} in ${whs.get(x.wh) ?? x.wh}: ${x.qty.neg().toFixed()} would be taken back out, but only ${Decimal.max(free, 0).toFixed()} is free there (the rest was sold, moved or is held for orders).` })
  }
  if (val.method === 'fifo') {
    for (const m of moves.filter(m => D(m.qty_in).gt(0) && COMPANY_KINDS.has(m.kind))) {
      const l = (await tx.query<{ qty_left: string }>(`SELECT COALESCE(sum(qty_left),0) AS qty_left FROM cost_layer WHERE company_id=$1 AND sku=$2 AND source=$3`, [p.companyId, m.sku, `${m.doc_type} ${m.doc_no}`])).rows[0]
      if (D(l?.qty_left ?? 0).lt(m.qty_in)) problems.push({ text: `${m.sku} received on ${m.doc_no} was partly sold or used since (first in, first out). Its cost cannot be taken back.` })
    }
  }
  // a bill's price difference that went into the item's cost
  const adj = await q<{ sku: string; amount: string; doc_no: string }>(`SELECT sku, amount, doc_no FROM item_cost_adjust WHERE company_id=$1 AND source_id = ANY($2)`)
  if (adj.length && val.method === 'fifo') problems.push({ text: `${adj[0]!.doc_no} changed the cost of stock already held (first in, first out). Its cost change cannot be taken back.` })
  // a purchase order that stays: a bill that went ahead of the goods, or moved the cost of goods received, can't be undone on its own
  const keptPo = chain.filter(d => d.type === 'purchase_order' && keep.has(d.id)).map(d => d.id)
  if (keptPo.length) {
    const r = await tx.query<{ doc_no: string; bill: string }>(
      `SELECT DISTINCT o.doc_no, b.doc_no AS bill FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
         JOIN purchase_order_line pl ON pl.company_id=l.company_id AND pl.po_id=COALESCE(l.po_id, b.po_id) AND pl.line_no=l.po_line_no
         JOIN purchase_order o ON o.company_id=pl.company_id AND o.id=pl.po_id
        WHERE l.company_id=$1 AND l.bill_id = ANY($2) AND pl.po_id = ANY($3) AND (pl.transit_qty <> 0 OR pl.recv_cost_adj <> 0)`, [p.companyId, selIds, keptPo])
    for (const x of r.rows) problems.push({ no: x.bill, text: `${x.bill} was billed ahead of the goods, or at a cost the goods receipt then took, on purchase order ${x.doc_no}. Tick purchase order ${x.doc_no} too, so the whole order goes.` })
  }

  // goods on the way, or received and not billed, on an account the item no longer uses: what opens again would stay there
  const moved = (await ledgersChanged(tx, p.companyId, { sel, journals })).filter(c => c.kind !== 'inventory')
  for (const kind of ['transit', 'grni'] as const) {
    const c = moved.filter(m => m.kind === kind)
    if (c.length && (await netOn(tx, p.companyId, jIds, kind)).length)
      problems.push({ text: `The ${LEDGER_RULES[kind].label.toLowerCase()} account of ${[...new Set(c.map(m => m.sku))].join(', ')} was changed after this was posted. Put it back to ${c[0]!.from_account ?? 'the usual account'} on the item first, or delete the whole chain.` })
  }
  // what changes
  const stock = [...net.values()].filter(x => !x.qty.isZero()).map(x => ({ sku: x.sku, name: names.get(x.sku) ?? x.sku, wh: x.wh, whName: whs.get(x.wh) ?? x.wh, qty: x.qty.toFixed() }))
  const lines = jIds.length ? (await tx.query<{ party_id: string | null; purpose: string | null; debit: string; credit: string }>(
    `SELECT l.party_id, a.purpose, l.debit, l.credit FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account WHERE l.company_id=$1 AND l.journal_id = ANY($2)`, [p.companyId, jIds])).rows : []
  const byParty = new Map<string, Decimal>()
  let debit = D(0), vatOut = D(0), vatIn = D(0)
  for (const l of lines) {
    debit = debit.plus(l.debit)
    if (l.purpose === 'vat_out') vatOut = vatOut.plus(l.credit).minus(l.debit)
    if (l.purpose === 'vat_in') vatIn = vatIn.plus(l.debit).minus(l.credit)
    if (l.party_id && (l.purpose === 'ar' || l.purpose === 'ap')) {
      // what the customer owes us (AR, a debit) or what we owe the supplier (AP, a credit) goes down by what these posted
      const eff = l.purpose === 'ar' ? D(l.debit).minus(l.credit) : D(l.credit).minus(l.debit)
      byParty.set(l.party_id, (byParty.get(l.party_id) ?? D(0)).minus(eff))
    }
  }
  const parties = byParty.size ? (await tx.query<{ id: string; name: string; kind: 'customer' | 'supplier' }>('SELECT id, name, kind FROM party WHERE company_id=$1 AND id = ANY($2)', [p.companyId, [...byParty.keys()]])).rows
    .map(x => ({ ...x, change: r2(byParty.get(x.id)!).toFixed(2) })).filter(x => x.change !== '0.00') : []
  return { chain, sel, problems: dedupe(problems), impact: { stock, parties, ledger: { entries: jIds.length, debit: r2(debit).toFixed(2) }, vat: { out: r2(vatOut).toFixed(2), in: r2(vatIn).toFixed(2) } },
    journals: journals.map(j => ({ id: j.id, date: j.date })), moves }
}
const dedupe = (x: Problem[]) => { const s = new Set<string>(); return x.filter(p => (s.has(p.text) ? false : (s.add(p.text), true))) }

/** The ledgers of the items on these documents that changed after the first of them was posted. */
async function ledgersChanged(tx: Tx, companyId: string, x: Pick<Plan, 'sel' | 'journals'>) {
  const ids = x.sel.map(d => d.id)
  const skus = (await tx.query<{ sku: string }>(
    `SELECT sku FROM stock_move WHERE company_id=$1 AND doc_id = ANY($2) UNION SELECT sku FROM purchase_bill_line WHERE company_id=$1 AND bill_id = ANY($2) AND sku IS NOT NULL
     UNION SELECT sku FROM goods_receipt_line WHERE company_id=$1 AND receipt_id = ANY($2) UNION SELECT sku FROM item_cost_adjust WHERE company_id=$1 AND source_id = ANY($2)`, [companyId, ids])).rows.map(r => r.sku)
  return changedSince(tx, companyId, x.journals.map(j => j.id), skus)
}

/** Put back what a deleted document's stock moves did: goods that left come back, goods that came in go out, at the same cost. */
async function undoMoves(tx: Tx, companyId: string, moves: Move[]) {
  const fifo = (await valuationOf(tx, companyId)).method === 'fifo'
  // goods that went out come back first, so goods that came in on the same chain can then leave
  const ordered = [...moves.filter(m => D(m.qty_out).gt(0)), ...moves.filter(m => D(m.qty_in).gt(0))]
  for (const m of ordered) {
    const out = D(m.qty_out).gt(0), q = out ? D(m.qty_out) : D(m.qty_in), value = D(m.value)
    const delta = out ? q : q.neg()
    await tx.query('INSERT INTO stock_balance (company_id, sku, wh) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, m.sku, m.wh])
    const b = (await tx.query<{ on_hand: string; reserved: string }>('SELECT on_hand, reserved FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [companyId, m.sku, m.wh])).rows[0]!
    const onHand = D(b.on_hand).plus(delta)
    if (!out && onHand.minus(b.reserved).lt(0)) throw conflict(`Not enough free stock of ${m.sku} to take back what ${m.doc_no} brought in.`)
    await tx.query('UPDATE stock_balance SET on_hand=$4, last_move_at=now() WHERE company_id=$1 AND sku=$2 AND wh=$3', [companyId, m.sku, m.wh, onHand.toFixed(4)])
    if (m.batch_no) {
      const u = await tx.query(`UPDATE stock_batch SET on_hand = on_hand + $5 WHERE company_id=$1 AND sku=$2 AND wh=$3 AND batch_no=$4 AND on_hand + $5 >= 0`, [companyId, m.sku, m.wh, m.batch_no, delta.toFixed(4)])
      if (!u.rowCount) throw conflict(`${m.sku}: batch ${m.batch_no} no longer holds what ${m.doc_no} brought in.`)
    }
    if (!COMPANY_KINDS.has(m.kind)) continue
    await tx.query('INSERT INTO item_cost (company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [companyId, m.sku])
    const c = (await tx.query<{ qty: string; avg_cost: string; book_value: string }>('SELECT qty, avg_cost, book_value FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [companyId, m.sku])).rows[0]!
    const q1 = D(c.qty).plus(delta)
    if (!out && q1.lt(0)) throw conflict(`${m.sku}: the company holds less than ${m.doc_no} brought in, so it cannot be taken back.`)
    const book = D(c.book_value).plus(out ? value : value.neg())
    if (fifo) {
      if (out) await tx.query('INSERT INTO cost_layer (company_id, sku, in_date, qty_in, qty_left, unit_cost, source) VALUES ($1,$2,$3,$4,$4,$5,$6)',
        [companyId, m.sku, m.move_date, q.toFixed(4), value.div(q).toFixed(6), `Deleted ${m.doc_no}`])
      else {
        let need = q
        const rows = (await tx.query<{ id: string; qty_left: string }>('SELECT id, qty_left FROM cost_layer WHERE company_id=$1 AND sku=$2 AND source=$3 AND qty_left > 0 ORDER BY id FOR UPDATE', [companyId, m.sku, `${m.doc_type} ${m.doc_no}`])).rows
        for (const r of rows) {
          if (need.lte(0)) break
          const take = Decimal.min(need, D(r.qty_left))
          await tx.query('UPDATE cost_layer SET qty_left = qty_left - $3 WHERE company_id=$1 AND id=$2', [companyId, r.id, take.toFixed(4)])
          need = need.minus(take)
        }
        if (need.gt(0)) throw conflict(`${m.sku} received on ${m.doc_no} was partly sold or used since, so its cost cannot be taken back.`)
      }
      await tx.query('UPDATE item_cost SET qty=$3, book_value=$4 WHERE company_id=$1 AND sku=$2', [companyId, m.sku, q1.toFixed(4), r2(book).toFixed(2)])
      await refreshFifoAverage(tx, companyId, m.sku)
    } else {
      // weighted average: the value these goods carried comes back in (or goes out) with them
      const v0 = D(c.qty).mul(c.avg_cost)
      const avg = q1.gt(0) ? Decimal.max(r4(v0.plus(out ? value : value.neg()).div(q1)), 0) : D(c.avg_cost)
      await tx.query('UPDATE item_cost SET qty=$3, avg_cost=$4, book_value=$5 WHERE company_id=$1 AND sku=$2', [companyId, m.sku, q1.toFixed(4), avg.toFixed(4), r2(book).toFixed(2)])
    }
  }
}

/** DN-04: a deleted receipt that had corrected the cost of goods delivered before it: the correction goes back to Inventory. */
async function undoShortfall(tx: Tx, companyId: string, ids: string[]) {
  for (const s of (await tx.query<{ sku: string; amount: string }>('SELECT sku, sum(amount) AS amount FROM stock_shortfall_cost WHERE company_id=$1 AND doc_id = ANY($2) GROUP BY sku', [companyId, ids])).rows) {
    const c = (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [companyId, s.sku])).rows[0]!
    const avg = D(c.qty).gt(0) ? Decimal.max(r4(D(c.qty).mul(c.avg_cost).plus(s.amount).div(c.qty)), 0) : D(c.avg_cost)
    await tx.query('UPDATE item_cost SET avg_cost=$3, book_value = book_value + $4 WHERE company_id=$1 AND sku=$2', [companyId, s.sku, avg.toFixed(4), r2(s.amount).toFixed(2)])
  }
  await tx.query('DELETE FROM stock_shortfall_cost WHERE company_id=$1 AND doc_id = ANY($2)', [companyId, ids])
}

/** The documents that stay: what they counted of the deleted ones is taken off again. */
async function fixSurvivors(tx: Tx, p: Principal, chain: ChainDoc[], sel: ChainDoc[]) {
  const c = p.companyId
  const ids = sel.map(d => d.id)
  const kept = (t: DocType) => chain.filter(d => d.type === t && !ids.includes(d.id)).map(d => d.id)
  const of = (t: DocType) => sel.filter(d => d.type === t).map(d => d.id)
  // a new version of a quotation goes: the version before it is with the customer again
  for (const qid of of('quotation')) await versionDeleted(tx, c, qid, ids)
  // enquiry, quotation, deal, request for quotation, material request: open again for what was made from them
  await tx.query(`UPDATE enquiry SET status='Open', quote_id=NULL WHERE company_id=$1 AND quote_id = ANY($2) AND NOT (id = ANY($2))`, [c, ids])
  for (const qid of kept('quotation')) {
    await tx.query(`UPDATE quotation SET merged_into_so=NULL WHERE company_id=$1 AND id=$2 AND merged_into_so = ANY($3)`, [c, qid, ids])
    const madeLeft = (await tx.query(`SELECT 1 FROM sales_order WHERE company_id=$1 AND quotation_id=$2 AND NOT (id = ANY($3)) LIMIT 1`, [c, qid, ids])).rowCount
    if (!madeLeft) await tx.query(`UPDATE quotation SET status = CASE WHEN sent_on IS NOT NULL THEN 'sent' ELSE 'ready' END, version=version+1 WHERE company_id=$1 AND id=$2 AND status='accepted'`, [c, qid])
    // what the customer declined on accepting goes with the acceptance (21 Dec)
    if (!madeLeft) await tx.query(`DELETE FROM quotation_decline WHERE company_id=$1 AND quotation_id=$2`, [c, qid])
  }
  await tx.query(`UPDATE deal SET so_id=NULL WHERE company_id=$1 AND so_id = ANY($2) AND NOT (id = ANY($2))`, [c, ids])
  await tx.query(`UPDATE rfq SET status='Open', po_id=NULL, award_supplier=NULL, award_reason=NULL, awarded_by=NULL, awarded_on=NULL, version=version+1 WHERE company_id=$1 AND po_id = ANY($2) AND NOT (id = ANY($2))`, [c, ids])
  await tx.query(`UPDATE material_request SET rfq_ids = ARRAY(SELECT x FROM unnest(rfq_ids) x WHERE NOT (x = ANY($2))), version=version+1 WHERE company_id=$1 AND rfq_ids && $2::text[] AND NOT (id = ANY($2))`, [c, ids])
  await unlinkSources(tx, c, ids)
  // orders waiting on a deleted purchase order wait for a new source
  await tx.query(`UPDATE sales_line SET bo_source_type=NULL, bo_source_id=NULL, bo_source_no=NULL, bo_expected=NULL WHERE company_id=$1 AND bo_source_type='po' AND bo_source_id = ANY($2)`, [c, of('purchase_order')])
  // a deleted sales order lets go of the stock it held
  for (const so of of('sales_order')) {
    const rows = (await tx.query<{ sku: string; wh: string; res: string }>(`SELECT l.sku, o.wh, sum(l.reserved_qty) AS res FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id
                                                                         WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id=$2 AND l.reserved_qty > 0 GROUP BY l.sku, o.wh`, [c, so])).rows
    for (const r of rows) await tx.query('UPDATE stock_balance SET reserved = greatest(reserved - $4, 0) WHERE company_id=$1 AND sku=$2 AND wh=$3', [c, r.sku, r.wh, r.res])
  }
  // sales orders that stay: delivered and invoiced again less what the deleted delivery notes and invoices took
  const keptSo = kept('sales_order')
  if (keptSo.length) {
    await tx.query(`UPDATE sales_line s SET delivered_qty = greatest(s.delivered_qty - x.qty, 0) FROM (
        SELECT COALESCE(l.so_id, d.so_id) AS so, l.so_line_no AS ln, sum(l.qty) AS qty FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
         WHERE l.company_id=$1 AND l.delivery_id = ANY($2) AND d.invoice_id IS NULL AND l.so_line_no IS NOT NULL GROUP BY 1, 2
        UNION ALL
        SELECT COALESCE(il.so_id, v.so_id), il.so_line_no, sum(l.qty) FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
          JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id JOIN sales_invoice_line il ON il.company_id=v.company_id AND il.invoice_id=v.id AND il.line_no=l.invoice_line_no
         WHERE l.company_id=$1 AND l.delivery_id = ANY($2) AND il.so_line_no IS NOT NULL GROUP BY 1, 2) x
      WHERE s.company_id=$1 AND s.doc_kind='so' AND s.doc_id = x.so AND s.line_no = x.ln AND s.doc_id = ANY($3)`, [c, of('delivery_note'), keptSo])
    await tx.query(`UPDATE sales_line s SET invoiced_qty = greatest(s.invoiced_qty - x.qty, 0) FROM (
        SELECT COALESCE(l.so_id, v.so_id) AS so, l.so_line_no AS ln, sum(l.qty) AS qty FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
         WHERE l.company_id=$1 AND l.invoice_id = ANY($2) AND l.so_line_no IS NOT NULL GROUP BY 1, 2) x
      WHERE s.company_id=$1 AND s.doc_kind='so' AND s.doc_id = x.so AND s.line_no = x.ln AND s.doc_id = ANY($3)`, [c, of('sales_invoice'), keptSo])
    await tx.query(`UPDATE sales_order o SET status = CASE WHEN t.inv = 0 THEN 'confirmed' WHEN t.left_ > 0 THEN 'partly_invoiced' ELSE 'invoiced' END, version=version+1
        FROM (SELECT doc_id, sum(invoiced_qty) AS inv, sum(qty - invoiced_qty) AS left_ FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id = ANY($2) GROUP BY doc_id) t
       WHERE o.company_id=$1 AND o.id=t.doc_id AND o.status IN ('partly_invoiced','invoiced')`, [c, keptSo])
  }
  // invoices that stay: delivered less the deleted delivery notes, paid less the deleted receipts
  const keptInv = kept('sales_invoice')
  if (keptInv.length) {
    await tx.query(`UPDATE sales_invoice_line il SET delivered_qty = greatest(il.delivered_qty - x.qty, 0), delivered_value = greatest(il.delivered_value - x.value, 0) FROM (
        SELECT d.invoice_id AS inv, l.invoice_line_no AS ln, sum(l.qty) AS qty, sum(l.value) AS value FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
         WHERE l.company_id=$1 AND l.delivery_id = ANY($2) AND d.invoice_id IS NOT NULL GROUP BY 1, 2
        UNION ALL
        SELECT di.invoice_id, di.invoice_line_no, sum(di.qty), sum(di.value) FROM delivery_invoice di WHERE di.company_id=$1 AND di.delivery_id = ANY($2) GROUP BY 1, 2) x
      WHERE il.company_id=$1 AND il.invoice_id = x.inv AND il.line_no = x.ln AND il.invoice_id = ANY($3)`, [c, of('delivery_note'), keptInv])
    await tx.query(`UPDATE sales_invoice v SET paid = greatest(v.paid - x.amount, 0) FROM (
        SELECT invoice_id, sum(amount) AS amount FROM customer_receipt_allocation WHERE company_id=$1 AND receipt_id = ANY($2) GROUP BY invoice_id) x
      WHERE v.company_id=$1 AND v.id = x.invoice_id AND v.id = ANY($3)`, [c, of('customer_receipt'), keptInv])
  }
  // purchase orders that stay: received and billed less the deleted goods receipts and bills
  const keptPo = kept('purchase_order')
  if (keptPo.length) {
    await tx.query(`UPDATE purchase_order_line pl SET received_qty = greatest(pl.received_qty - x.qty, 0) FROM (
        SELECT COALESCE(l.po_id, g.po_id) AS po, l.po_line_no AS ln, sum(l.qty) AS qty FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
         WHERE l.company_id=$1 AND l.receipt_id = ANY($2) AND l.po_line_no IS NOT NULL GROUP BY 1, 2) x
      WHERE pl.company_id=$1 AND pl.po_id = x.po AND pl.line_no = x.ln AND pl.po_id = ANY($3)`, [c, of('goods_receipt'), keptPo])
    await tx.query(`UPDATE purchase_order_line pl SET billed_qty = greatest(pl.billed_qty - x.qty, 0) FROM (
        SELECT COALESCE(l.po_id, b.po_id) AS po, l.po_line_no AS ln, sum(l.qty) AS qty FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
         WHERE l.company_id=$1 AND l.bill_id = ANY($2) AND l.po_line_no IS NOT NULL AND l.sku IS NOT NULL GROUP BY 1, 2) x
      WHERE pl.company_id=$1 AND pl.po_id = x.po AND pl.line_no = x.ln AND pl.po_id = ANY($3)`, [c, of('purchase_bill'), keptPo])
    await tx.query(`UPDATE purchase_order o SET status = CASE WHEN t.rec = 0 THEN 'open' WHEN t.left_ > 0 THEN 'partly_received' ELSE 'received' END, version=version+1
        FROM (SELECT po_id, sum(received_qty) AS rec, sum(greatest(qty - received_qty, 0)) AS left_ FROM purchase_order_line WHERE company_id=$1 AND po_id = ANY($2) GROUP BY po_id) t
       WHERE o.company_id=$1 AND o.id=t.po_id AND o.status IN ('partly_received','received')`, [c, keptPo])
  }
  // bills that stay: paid less the deleted payments
  const keptBill = kept('purchase_bill')
  if (keptBill.length)
    await tx.query(`UPDATE purchase_bill b SET paid = greatest(b.paid - x.amount, 0) FROM (
        SELECT bill_id, sum(amount) AS amount FROM supplier_payment_allocation WHERE company_id=$1 AND payment_id = ANY($2) GROUP BY bill_id) x
      WHERE b.company_id=$1 AND b.id = x.bill_id AND b.id = ANY($3)`, [c, of('supplier_payment'), keptBill])
  // a deleted bill's price difference leaves the cost of the goods still held (weighted average)
  const adj = (await tx.query<{ sku: string; amount: string }>(`SELECT sku, sum(amount) AS amount FROM item_cost_adjust WHERE company_id=$1 AND source_id = ANY($2) GROUP BY sku`, [c, of('purchase_bill')])).rows
  for (const a of adj) {
    const ic = (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [c, a.sku])).rows[0]
    if (!ic) continue
    const avg = D(ic.qty).gt(0) ? Decimal.max(r4(D(ic.qty).mul(ic.avg_cost).minus(a.amount).div(ic.qty)), 0) : D(ic.avg_cost)
    await tx.query('UPDATE item_cost SET avg_cost=$3, book_value = book_value - $4 WHERE company_id=$1 AND sku=$2', [c, a.sku, avg.toFixed(4), r2(a.amount).toFixed(2)])
  }
}

const Body = z.object({ ids: z.array(z.string().min(1).max(80)).min(1).max(MAX_DOCS) })
const DelBody = Body.extend({ reason: z.string().trim().min(3, 'Say why the documents are deleted.').max(500), password: z.string().min(1, 'Enter your password.').max(1024) })

const ownerOnly = (p: Principal) => { if (p.roleId !== 'owner') throw forbidden('Only the Owner can delete a chain of documents.') }
const docOut = (d: ChainDoc) => ({ type: d.type, id: d.id, label: d.label, no: d.no, date: d.date, amount: d.amount, currency: d.currency, status: d.status, party: d.party, posted: d.posted, supported: d.supported, children: d.children })

/** Deletes the planned documents, last first: stock put back, the documents they came from open again, a Deleted documents record, then hidden. */
export async function removeDocs(tx: Tx, p: Principal, t: DocType, id: string, x: Plan, reason: string, ip: string, action: 'chain_delete' | 'posted_delete' | 'posted_amend',
  /** BR-105 amend: runs after the reversal and before the documents are hidden (the amended one gives up its number) */
  beforeHide?: (deletionNo: string) => Promise<void>) {
  // an item's stock account changed since these were posted: what they take off the old account is moved to the new one
  const jIds = x.journals.map(j => j.id), changed = await ledgersChanged(tx, p.companyId, x)
  const stockMoved = changed.some(c => c.kind === 'inventory')
  const books = async () => new Map(stockMoved ? (await tx.query<{ sku: string; v: string }>('SELECT sku, book_value AS v FROM item_cost WHERE company_id=$1', [p.companyId])).rows.map(r => [r.sku, D(r.v)]) : [])
  const was = await books()
  await undoMoves(tx, p.companyId, x.moves)
  await undoShortfall(tx, p.companyId, x.sel.map(d => d.id))
  await fixSurvivors(tx, p, x.chain, x.sel)
  const delId = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'DEL', today())
  const docs = [...x.sel].sort((a, b2) => b2.rank - a.rank || b2.date.localeCompare(a.date) || b2.no.localeCompare(a.no))
    .map(d => ({ type: d.type, label: d.label, id: d.id, no: d.no, date: d.date, amount: d.amount, currency: d.currency, status: d.status, party: d.party }))
  await tx.query(`INSERT INTO chain_deletion (company_id, id, doc_no, deleted_by, reason, docs, impact) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [p.companyId, delId, docNo, p.userId, reason, JSON.stringify(docs), JSON.stringify(x.impact)])
  if (stockMoved) await evenStockAccounts(tx, p, docNo, jIds, new Map([...(await books())].map(([sku, v]) => [sku, v.minus(was.get(sku) ?? 0)] as const).filter(([, v]) => !v.isZero())))
  // a deleted (or amended) bill gives up the supplier's invoice number too: the same invoice is entered again as the correct one
  for (const d of x.sel) if (d.type === 'purchase_bill') await tx.query(`UPDATE purchase_bill SET supplier_invoice_no = supplier_invoice_no || '~' || $3 WHERE company_id=$1 AND id=$2`, [p.companyId, d.id, docNo])
  if (beforeHide) await beforeHide(docNo)
  // last: hide them (every read after this leaves them out)
  for (const d of x.sel) await tx.query('INSERT INTO hidden_doc (company_id, id, kind, deletion_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.companyId, d.id, d.type, delId])
  for (const j of x.journals) await tx.query(`INSERT INTO hidden_doc (company_id, id, kind, deletion_id) VALUES ($1,$2,'journal',$3) ON CONFLICT DO NOTHING`, [p.companyId, j.id, delId])
  await audit(tx, p, action, t, id, { docs: docs.map(d => `${d.label} ${d.no}`) }, { deletion: docNo, reason, impact: x.impact }, ip)
  return { id: delId, docNo, deleted: docs.map(d => ({ label: d.label, no: d.no })) }
}

/** BR-105: the posted documents that the Owner and Finance may delete on their own, with a reason */
export const POSTED_DELETE = new Set<string>(['sales_invoice', 'delivery_note', 'customer_receipt', 'goods_receipt', 'purchase_bill', 'supplier_payment'])
export const postedTyped = (t: string): DocType => { if (!POSTED_DELETE.has(t) || !isType(t)) throw notFound('Document type'); return t }
/** the Owner, or Finance (finance post) within their branches */
export const mayDeletePostedRole = (p: Principal) => p.roleId === 'owner' || can(p, 'finance', 'post')
const BRANCH_SQL: Partial<Record<DocType, string>> = {
  sales_invoice: 'x.branch_id', customer_receipt: 'x.branch_id', goods_receipt: 'x.branch_id', purchase_bill: 'x.branch_id', supplier_payment: 'x.branch_id',
  delivery_note: '(SELECT branch_id FROM warehouse w WHERE w.company_id=x.company_id AND w.id=x.wh)',
}
export async function mayDeletePosted(tx: Tx, p: Principal, t: DocType, id: string) {
  if (!mayDeletePostedRole(p)) throw forbidden('Only the Owner and Finance delete a posted document.')
  const r = (await tx.query<{ b: string | null }>(`SELECT ${BRANCH_SQL[t]} AS b FROM ${SPECS[t].table} x WHERE x.company_id=$1 AND x.id=$2`, [p.companyId, id])).rows[0]
  if (!r) throw notFound(SPECS[t].label)
  if (p.roleId !== 'owner' && p.branches !== 'all' && r.b && !p.branches.includes(r.b)) throw notFound(SPECS[t].label)
  // Process Setup (22 Dec): who may delete or amend it after posting, per step and branch
  const [flow, step] = POSTED_STEP[t]!
  const who = (await proc.currentDef(tx, p, flow, r.b))?.rules.posted?.[step] ?? 'owner_finance'
  if (who === 'off') throw forbidden(`Workflow Studio does not allow a posted ${SPECS[t].label.toLowerCase()} to be deleted or amended. Reverse it with its return or a journal instead.`)
  if (who === 'owner' && p.roleId !== 'owner') throw forbidden(`Workflow Studio lets only the Owner delete or amend a posted ${SPECS[t].label.toLowerCase()}.`)
}
/** the Process Setup step of each posted document */
const POSTED_STEP: Partial<Record<DocType, [Flow, string]>> = {
  sales_invoice: ['sales', 'invoice'], delivery_note: ['sales', 'delivery_note'], customer_receipt: ['sales', 'payment'],
  goods_receipt: ['purchase', 'goods_receipt'], purchase_bill: ['purchase', 'bill'], supplier_payment: ['purchase', 'payment'],
}
/** the plan for this one document; later documents made from it stop it, by name */
export async function postedPlan(tx: Tx, p: Principal, t: DocType, id: string, withIt: string[] = []): Promise<Plan> {
  const x = await plan(tx, p, t, id, [id, ...withIt])
  const later = x.sel.filter(d => d.id !== id && !withIt.includes(d.id))
  if (later.length) {
    const self = x.chain.find(d => d.id === id)!
    x.problems.unshift({ no: later[0]!.no, text: `${later.map(d => `${d.label} ${d.no}`).join(', ')} ${later.length === 1 ? 'was' : 'were'} made from ${self.label} ${self.no}. Delete ${later.length === 1 ? 'it' : 'them'} first, or ask the Owner to delete the whole chain.` })
  }
  return x
}

export async function chainDeleteRoutes(app: FastifyInstance) {
  const db = app.db
  const typed = (t: string) => { if (!isType(t)) throw notFound('Document type'); return t }

  app.get('/chain-delete/:type/:id', async req => {
    const p = me(req); ownerOnly(p)
    const { type, id } = req.params as { type: string; id: string }
    return withCompany(db, p.companyId, async tx => ({ docs: (await chainOf(tx, p.companyId, typed(type), id)).map(docOut) }))
  })

  app.post('/chain-delete/:type/:id/preview', async req => {
    const p = me(req); ownerOnly(p)
    const { type, id } = req.params as { type: string; id: string }
    const b = Body.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const x = await plan(tx, p, typed(type), id, b.ids)
      return { selected: x.sel.map(d => d.id), problems: x.problems, impact: x.impact }
    })
  })

  app.post('/chain-delete/:type/:id', async req => {
    const p = me(req); ownerOnly(p)
    const { type, id } = req.params as { type: string; id: string }
    const b = DelBody.parse(req.body)
    const t = typed(type)
    // the password first, in its own transaction, so a wrong one stays in the audit trail
    const ok = await withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ password_hash: string }>('SELECT password_hash FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, p.userId])
      const good = !!r.rows[0] && await verifyPassword(b.password, r.rows[0].password_hash)
      if (!good) await audit(tx, p, 'chain_delete_refused', t, id, null, { reason: 'wrong password' }, req.ip)
      return good
    })
    // 400, not 401: a 401 tells the screen the session ended and signs the Owner out
    if (!ok) throw badRequest('The password is not right.')
    return withCompany(db, p.companyId, async tx => {
      // one chain delete at a time in a company: the checks and the changes see the same books
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`chain-delete|${p.companyId}`])
      const x = await plan(tx, p, t, id, b.ids)
      if (x.problems.length) throw conflict(`These documents cannot be deleted: ${x.problems.map(q => q.text).join(' ')}`)
      return removeDocs(tx, p, t, id, x, b.reason, req.ip, 'chain_delete')
    })
  })

  /*
   * BR-105 (20 Dec): a posted document (invoice, bill, goods receipt, delivery, receipt, payment) deleted on its own by the
   * Owner or Finance, with a reason, while nothing was made from it. The same engine as the chain delete: its stock and
   * ledger entries are reversed so every report reads as if it had never been posted, the document it came from is open
   * again, the number is not reused, and Settings › Deleted documents keeps the record. Refused, naming them, when later
   * documents were made from it (delete those first, or the Owner deletes the whole chain), when the books are closed
   * for its date or a filed VAT return holds it (Q4), and in every other case the chain delete refuses.
   */
  app.get('/posted-delete/:type/:id', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    const t = postedTyped(type)
    return withCompany(db, p.companyId, async tx => {
      await mayDeletePosted(tx, p, t, id)
      const x = await postedPlan(tx, p, t, id)
      return { allowed: true, problems: x.problems, impact: x.impact, doc: docOut(x.chain.find(d => d.id === id)!) }
    })
  })
  app.post('/posted-delete/:type/:id', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    const t = postedTyped(type)
    const b = z.object({ reason: z.string().trim().min(3, 'Say why it is deleted.').max(500) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`chain-delete|${p.companyId}`])
      await mayDeletePosted(tx, p, t, id)
      const x = await postedPlan(tx, p, t, id)
      if (x.problems.length) throw conflict(`It cannot be deleted: ${x.problems.map(q => q.text).join(' ')}`)
      return removeDocs(tx, p, t, id, x, b.reason, req.ip, 'posted_delete')
    })
  })

  /** Settings › Deleted documents: the Owner, and Finance (who answer for the books), see every deletion. */
  app.get('/deleted-documents', async req => {
    const p = me(req)
    if (p.roleId !== 'owner' && !can(p, 'finance', 'view')) throw forbidden('Only the Owner and Finance see deleted documents.')
    // the Cancelled Invoices report: only the invoices, and for someone kept to their branches only those of their branches
    const { of } = z.object({ of: z.literal('invoices').optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<{ docs: { type: string; id: string }[] }>(
      `SELECT d.id, d.doc_no AS "docNo", d.deleted_at AS "deletedAt", u.name AS "deletedBy", d.reason, d.docs, d.impact
         FROM chain_deletion d LEFT JOIN app_user u ON u.company_id=d.company_id AND u.id=d.deleted_by WHERE d.company_id=$1 ORDER BY d.deleted_at DESC LIMIT 5000`, [p.companyId])).rows
      if (!of) return { rows }
      const mine = p.branches === 'all' ? null : new Set((await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM deleted_invoice_branches()')).rows.filter(v => canBranch(p, v.branch_id)).map(v => v.id))
      return { rows: rows.map(r => ({ ...r, docs: r.docs.filter(d => d.type === 'sales_invoice' && (!mine || mine.has(d.id))) })).filter(r => r.docs.length) }
    })
  })
}
