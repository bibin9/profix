/* 28 Dec (client: "copy and create option in each document, copy from existing details"): Copy on every saved document opens
 * the New form of the same kind, filled in from it. It is a document of its own: nothing is saved until Save, which keeps a
 * draft as always, and the old document is not touched.
 *
 * What comes over: the customer or supplier, the store, currency, lines, prices, discounts and terms.
 * What does not: numbers and references, batches, attachments, approvals, and the order, receipt, invoices or bills behind
 * it. Dates start again from today. What can no longer be used (an item or a customer switched off, a store of another
 * branch) is left out and said on the form (DocCopy.left). */
import type { DrawerSpec } from './store'
import type { Data, DocFx, ModuleId, PermAction } from './types'
import { api, billLinesOnServer, materialRequestOnServer, postingDraftOnServer, rfqOnServer, unitIn, type SPostingDraft } from './server'
import { rateOn } from './currency'
import { invoiceBalance, priceFor } from './engine'
import { billBalance } from './accounting'
import { currencyCode, round2, today } from './util'
import { tf, t } from './i18n'

/** What a New form starts with when it was opened by Copy: the document it came from and what was left out. */
export interface DocCopy { no: string; form: Record<string, unknown>; left?: string[] }
export interface CopyCtx { data: Data; server: boolean; branches: 'all' | readonly string[] }

type Spec = { kind: string } & Record<string, unknown>
type Perm = [ModuleId, PermAction]
/** What a posted invoice's own reading gives beyond the list's. */
interface SInvCopy { costCentre?: string | null; wh: string; salesmanId: string | null; saleType: string | null
  lines: { sku: string; description?: string; qty: string; unitPrice: string; discount: string; docDiscount?: string | null; taxCode?: string | null; costCentre?: string | null; uom?: string | null; uomFactor?: string; uomMix?: boolean }[] }
/** A form line as the line editor keeps it. */
interface Line { sku: string; qty: number; amount?: number; uom?: string; mix?: boolean; disc?: number; tax?: string; desc?: string; cc?: string }

/** The right that Save on each form asks for: Copy shows only to those who can save the copy. */
const PERM: Record<string, Perm> = {
  enquiry: ['sales', 'create'], quote: ['sales', 'create'], so: ['sales', 'create'], invoice: ['sales', 'create'], dn: ['sales', 'post'], srn: ['finance', 'create'],
  mr: ['procurement', 'create'], rfq: ['procurement', 'create'], po: ['procurement', 'create'], grn: ['procurement', 'post'], prn: ['procurement', 'post'], lcv: ['procurement', 'post'],
  bill: ['finance', 'create'], payment: ['finance', 'post'], journal: ['finance', 'post'], pdc: ['finance', 'post'],
  transfer: ['inventory', 'create'], ste: ['inventory', 'post'], claim: ['hr', 'create'], bom: ['manufacturing', 'create'], wo: ['manufacturing', 'create'],
}
/** Entered without an order or invoice behind them only on the server. */
const SERVER_ONLY = new Set(['dn', 'srn', 'grn', 'prn', 'posting-draft'])
const DRAFT_PERM: Partial<Record<SPostingDraft['docType'], Perm>> = {
  invoice: PERM.invoice, delivery: PERM.dn, credit_note: PERM.srn, grn: PERM.grn, purchase_return: PERM.prn, bill: PERM.bill, receipt: PERM.payment, supplier_payment: PERM.payment,
  journal: PERM.journal, pdc: PERM.pdc, stock_entry: PERM.ste, landed_cost: PERM.lcv, expense_claim: PERM.claim,
}

/** Can this saved record be copied, and the right it takes. null: no Copy on it (a form, a payroll payment, an opening invoice…). */
export function copyPerm(spec: Spec | null | undefined, data: Data, server: boolean): Perm | null {
  if (!spec || spec.draftOf || typeof spec.id !== 'string' || !PERM[spec.kind] || (!server && SERVER_ONLY.has(spec.kind))) return null
  const id = spec.id
  switch (spec.kind) {
    case 'invoice': { const i = data.invoices.find(x => x.id === id); return i && !i.opening && !i.interco && (server || !!i.lines?.length || !!i.soId) ? PERM.invoice! : null }
    case 'bill': { const b = data.bills.find(x => x.id === id)
      return b && !b.opening && !b.interco && !b.landedFor && (server || !!b.expenseAccount) ? PERM.bill! : null }
    case 'payment': { const p = data.payments.find(x => x.id === id); return p && (p.kind === 'receipt' || p.kind === 'supplier') ? PERM.payment! : null }
    case 'ste': { const e = (data.stockEntries ?? []).find(x => x.id === id); return e && e.purpose !== 'Stock Count' ? PERM.ste! : null }
    case 'journal': return data.journals.some(x => x.id === id && x.auto) ? null : PERM.journal!
  }
  return PERM[spec.kind]!
}
/** The same for a posting draft. One made from an order, a receipt or an invoice takes its lines from there: copy that document instead. */
export function draftCopyPerm(d: Pick<SPostingDraft, 'docType'> & { form?: Record<string, unknown> }): Perm | null {
  const f = d.form
  if (!f || f.from || f.multi || f.fromQuote || f.invoiceId || f.poId || (d.docType === 'bill' && f.mode === 'po')) return null
  return DRAFT_PERM[d.docType] ?? null
}

const num = (x: unknown) => Number(x ?? 0) || 0
const text = (n: number) => (n ? String(round2(n)) : '')

/** Checks what the old document holds against today's masters, and keeps the words for what had to be left out. */
function checker({ data, branches }: CopyCtx) {
  const left: string[] = []
  const say = (s: string) => { if (!left.includes(s)) left.push(s) }
  const live = new Map(data.items.filter(i => !i.inactive).map(i => [i.sku, i]))
  return {
    left,
    lines<T extends { sku: string }>(ls: T[], stockOnly = false): T[] {
      return ls.filter(l => {
        const it = live.get(l.sku)
        if (!it) say(tf('{sku} is no longer in use', { sku: l.sku }))
        else if (stockOnly && it.kind) say(tf('{sku} is not a stock item', { sku: l.sku }))
        return !!it && !(stockOnly && it.kind)
      })
    },
    party(kind: 'customers' | 'suppliers', id: string): string {
      if (!id) return ''
      const p = data[kind].find(x => x.id === id)
      if (p && !p.inactive) return id
      const old = p ?? (kind === 'customers' ? data.inactiveCustomers : data.inactiveSuppliers)?.find(x => x.id === id)
      say(tf(kind === 'customers' ? 'the customer {name} is no longer in use' : 'the supplier {name} is no longer in use', { name: old?.name ?? id }))
      return ''
    },
    /** undefined: the form takes its own first store */
    wh(id: string | undefined): string | undefined {
      if (!id) return undefined
      const w = data.warehouses.find(x => x.id === id)
      if (w && (branches === 'all' || branches.includes(w.branchId))) return id
      say(w ? tf('the warehouse {name} is not one of yours', { name: w.name }) : t('its warehouse, which is not one of yours'))
      return undefined
    },
    branch(id: string | undefined): string | undefined { return id && data.branches.some(b => b.id === id) && (branches === 'all' || branches.includes(id)) ? id : undefined },
    account(code: string): boolean {
      const ok = data.accounts.some(a => a.code === code)
      if (!ok) say(tf('account {code} is no longer in use', { code }))
      return ok
    },
    say,
  }
}

/** The document's currency at today's rate (the old one where no rate is kept), and what turns its old AED amounts into the same foreign prices today. */
function money(data: Data, fx: DocFx | undefined): { fxp: { currency: string; rate: string }; at: (aed: number) => number; same: boolean } {
  if (!fx || fx.currency === currencyCode()) return { fxp: { currency: currencyCode(), rate: '' }, at: x => x, same: true }
  const rate = rateOn(data, fx.currency, today()) || fx.rate, k = fx.rate > 0 ? rate / fx.rate : 1
  return { fxp: { currency: fx.currency, rate: String(rate) }, at: x => (k === 1 ? x : Math.round(x * k * 1e6) / 1e6), same: k === 1 }
}
const unit = (l: { uom?: string; mix?: boolean; desc?: string }) => ({ ...(l.mix ? { mix: true } : l.uom ? { uom: l.uom } : {}), ...(l.desc ? { desc: l.desc } : {}) })
const sale = (l: { sku: string; qty: number; price: number; list?: number; disc?: number; tax?: string; uom?: string; mix?: boolean; desc?: string; cc?: string }, at: (x: number) => number): Line =>
  ({ sku: l.sku, qty: l.qty, amount: at(l.list ?? l.price), ...(l.disc ? { disc: l.disc } : {}), ...unit(l), ...(l.tax ? { tax: l.tax } : {}), ...(l.cc ? { cc: l.cc } : {}) })
const gone = () => new Error(t('This document could not be read. Refresh and try again.'))
const must = <T,>(x: T | undefined | null): T => { if (!x) throw gone(); return x }

/** The New form of the same kind, filled in from this record. Throws with the reason where it cannot be. */
export async function copyOf(spec: Spec, ctx: CopyCtx): Promise<DrawerSpec> {
  const { data: d, server } = ctx, id = String(spec.id), c = checker(ctx)
  const copy = (no: string, form: Record<string, unknown>): { copy: DocCopy } => ({ copy: { no, form, ...(c.left.length ? { left: c.left } : {}) } })
  switch (spec.kind) {
    case 'enquiry': {
      const e = must(d.enquiries.find(x => x.id === id))
      return { kind: 'enquiry-new', ...copy(e.no, { customerId: c.party('customers', e.customerId), source: e.source, subject: e.subject, wh: c.wh(e.wh), lines: c.lines(e.lines).map(l => ({ sku: l.sku, qty: l.qty, amount: l.price, ...unit(l) })) }) }
    }
    case 'quote': {
      const q = must(d.quotations.find(x => x.id === id)), m = money(d, q.fx)
      return { kind: 'quote-new', ...copy(q.no, { customerId: c.party('customers', q.customerId), wh: c.wh(q.wh), lines: c.lines(q.lines).map(l => sale(l, m.at)), discount: text(m.at(q.discount ?? 0)), roundOff: m.same ? text(q.roundOff ?? 0) : '', fxp: m.fxp }) }
    }
    case 'so': {
      const s = must(d.salesOrders.find(x => x.id === id)), m = money(d, s.fx)
      return { kind: 'so-new', ...copy(s.no, { customerId: c.party('customers', s.customerId), ...(s.salesmanId ? { salesmanId: s.salesmanId } : {}), ...(s.costCentre ? { cc: s.costCentre } : {}), wh: c.wh(s.wh), lines: c.lines(s.lines).map(l => sale(l, m.at)), discount: text(m.at(s.discount ?? 0)), roundOff: m.same ? text(s.roundOff ?? 0) : '', fxp: m.fxp }) }
    }
    case 'invoice': {
      const i = must(d.invoices.find(x => x.id === id)), m = money(d, i.fx)
      const so = i.soId ? d.salesOrders.find(x => x.id === i.soId) : undefined
      let lines: Line[], wh = so?.wh, salesmanId = i.salesmanId, saleType = i.saleType, discount = i.docDiscount ?? 0, cc = ''
      if (server) {
        const v = await api<SInvCopy>('GET', `/sales-invoices/${encodeURIComponent(id)}`)
        wh = v.wh; cc = v.costCentre ?? ''; salesmanId = v.salesmanId ?? undefined; saleType = v.saleType === 'cash' ? 'cash' : 'credit'
        discount = v.lines.reduce((s, l) => s + num(l.docDiscount), 0)
        lines = v.lines.map(l => { const gross = num(l.qty) * num(l.unitPrice), own = Math.max(0, num(l.discount) - num(l.docDiscount))
          return { sku: l.sku, qty: num(l.qty), amount: m.at(num(l.unitPrice)), ...(own && gross ? { disc: Math.round(own / gross * 1e6) / 1e4 } : {}), ...unitIn(l), ...(l.taxCode ? { tax: l.taxCode } : {}), ...(l.costCentre ? { cc: l.costCentre } : {}) } })
      } else lines = (i.lines?.length ? i.lines : so?.lines ?? []).map(l => sale(l, m.at))
      const kept = c.lines(lines)
      return { kind: 'invoice-new', ...copy(i.no, { customerId: c.party('customers', i.customerId), ...(salesmanId ? { salesmanId } : {}), ...(cc ? { cc } : {}), ...(saleType ? { saleType } : {}), wh: c.wh(wh), lines: kept, discount: text(m.at(discount)), roundOff: m.same ? text(i.roundOff ?? 0) : '', fxp: m.fxp }) }
    }
    case 'dn': {
      const n = await api<{ docNo: string; customerId: string; wh: string; vehicle?: string | null; invoices: { id: string }[] | null; lines: { sku: string; description?: string; qty: string; soId: string | null; soLineNo: number | null }[] }>('GET', `/delivery-notes/${encodeURIComponent(id)}`)
      const inv = (n.invoices ?? []).map(x => d.invoices.find(y => y.id === x.id)).find(Boolean)
      const lines = n.lines.map((l): Line => {
        // the price agreed on the order or invoice it was sent for; the customer's price of today where neither is at hand
        const o = d.salesOrders.find(x => x.id === l.soId)?.lines.find((x, i) => (x.lineNo ?? i + 1) === l.soLineNo) ?? inv?.lines?.find(x => x.sku === l.sku)
        const of = o && { ...sale(o, x => x), qty: num(l.qty) }
        // entered in boxes, and only some of them sent: the quantity says it in the item's own unit
        if (of && o.qty !== num(l.qty)) { delete of.uom; delete of.mix }
        return { sku: l.sku, qty: num(l.qty), amount: priceFor(d, n.customerId, l.sku), ...of, ...(l.description ? { desc: l.description } : {}) }
      })
      const cc = d.salesOrders.find(x => x.id === n.lines[0]?.soId)?.costCentre
      return { kind: 'dn-new', ...copy(n.docNo, { cust: c.party('customers', n.customerId), ...(cc ? { cc } : {}), wh: c.wh(n.wh), vehicle: n.vehicle ?? '', lines: c.lines(lines, true) }) }
    }
    case 'srn': {
      const r = must((d.salesReturns ?? []).find(x => x.id === id))
      const n = (await api<{ id: string; lines: { sku: string; description?: string; qty: string; net: string; docDiscount?: string | null; taxCode?: string | null }[] }[]>('GET', `/credit-notes?ids=${encodeURIComponent(id)}`)).find(x => x.id === id)
      const disc = (n?.lines ?? []).reduce((s, l) => s + num(l.docDiscount), 0)
      const lines: Line[] = n ? n.lines.map(l => ({ sku: l.sku, qty: num(l.qty), amount: num(l.qty) ? Math.round((num(l.net) + num(l.docDiscount)) / num(l.qty) * 1e6) / 1e6 : 0, ...(l.taxCode ? { tax: l.taxCode } : {}), ...(l.description ? { desc: l.description } : {}) }))
        : r.lines.map(l => ({ sku: l.sku, qty: l.qty, amount: l.price, ...(l.desc ? { desc: l.desc } : {}) }))
      return { kind: 'ret-direct', for: 'srn', ...copy(r.creditNoteNo || r.no, { party: c.party('customers', r.customerId), ...(r.costCentre ? { cc: r.costCentre } : {}), wh: c.wh(r.wh), reason: r.reason, lines: c.lines(lines), adj: { ...(disc ? { disc: text(disc) } : {}), ...(r.roundOff ? { ro: text(r.roundOff) } : {}) } }) }
    }
    case 'prn': {
      const r = must(d.purchaseReturns.find(x => x.id === id))
      return { kind: 'ret-direct', for: 'prn', ...copy(r.no, { party: c.party('suppliers', r.supplierId), ...(r.costCentre ? { cc: r.costCentre } : {}), wh: c.wh(r.wh), reason: r.reason, lines: c.lines(r.lines).map(l => ({ sku: l.sku, qty: l.qty, amount: l.cost, ...(l.desc ? { desc: l.desc } : {}) })), adj: { ...(r.docDiscount ? { disc: text(r.docDiscount) } : {}), ...(r.roundOff ? { ro: text(r.roundOff) } : {}) } }) }
    }
    case 'mr': {
      const r = server ? await materialRequestOnServer(id) : must(d.materialRequests.find(x => x.id === id))
      return { kind: 'mr-new', ...copy('docNo' in r ? r.docNo : r.no, { wh: c.wh(r.wh), purpose: r.purpose, lines: c.lines(plain(r.lines)) }) }
    }
    case 'rfq': {
      const r = server ? await rfqOnServer(id) : must(d.rfqs.find(x => x.id === id))
      return { kind: 'rfq-new', ...copy('docNo' in r ? r.docNo : r.no, { wh: c.wh(r.wh), sups: r.supplierIds.filter(s => c.party('suppliers', s)), lines: c.lines(plain(r.lines)) }) }
    }
    case 'po': {
      const p = must(d.pos.find(x => x.id === id)), m = money(d, p.fx)
      // reverse charge follows the supplier, never the line
      return { kind: 'po-new', ...copy(p.no, { supplierId: c.party('suppliers', p.supplierId), ...(p.costCentre ? { cc: p.costCentre } : {}), wh: c.wh(p.wh), lines: c.lines(p.lines, true).map(l => ({ sku: l.sku, qty: l.qty, amount: m.at(l.cost), ...unit(l), ...(l.discPct ? { disc: l.discPct } : {}), ...(l.tax && l.tax !== 'RC' ? { tax: l.tax } : {}), ...(l.cc ? { cc: l.cc } : {}) })), docDisc: text(m.at(p.docDiscount ?? 0)), roundOff: m.same ? text(p.roundOff ?? 0) : '', fxp: m.fxp }) }
    }
    case 'grn': {
      const g = must((d.grns ?? []).find(x => x.id === id))
      return { kind: 'grn-new', ...copy(g.no, { sup: c.party('suppliers', g.supplierId), wh: c.wh(g.wh), lines: c.lines(g.lines, true).map(l => ({ sku: l.sku, qty: l.qty, amount: l.cost, ...unit({ uom: l.uom, mix: l.mix, desc: l.description }) })) }) }
    }
    case 'bill': {
      const b = must(d.bills.find(x => x.id === id)), m = money(d, b.fx), common = { branchId: c.branch(b.branchId), sup: c.party('suppliers', b.supplierId), fxp: m.fxp, ...(b.costCentre ? { billCc: b.costCentre } : {}) }
      if (!server) return { kind: 'bill-new', ...copy(b.no, { ...common, mode: 'expense', account: b.expenseAccount, net: String(b.net), memo: b.memo }) }
      const ls = await billLinesOnServer(id), goods = ls.filter(l => l.sku), costs = ls.filter(l => !l.sku && l.account)
      const disc = ls.reduce((s, l) => s + num(l.docDiscount), 0)
      const adj = { ...(disc ? { disc: text(m.at(disc)) } : {}), ...(b.roundOff && m.same ? { ro: text(b.roundOff) } : {}) }
      if (goods.length) {
        for (const l of costs) c.say(tf('{what}, {amt}: enter it on a bill of its own', { what: l.chargeType ?? l.accountName ?? l.account ?? '', amt: num(l.net).toFixed(2) }))
        const wh = goods.find(l => l.wh)?.wh ?? d.pos.find(p => p.id === b.poId)?.wh ?? d.grns?.find(g => g.no === b.receiptNo)?.wh ?? d.warehouses.find(w => w.branchId === b.branchId)?.id
        // the form has no discount of its own on a line, so the price is what the line came to
        const lines = goods.map((l): Line => ({ sku: l.sku!, qty: num(l.qty), amount: num(l.qty) ? Math.round(m.at((num(l.net) + num(l.docDiscount)) / num(l.qty)) * 1e6) / 1e6 : 0, ...unitIn(l), ...(l.taxCode && l.taxCode !== 'RC' ? { tax: l.taxCode } : {}), ...(l.costCentre ? { cc: l.costCentre } : {}) }))
        return { kind: 'bill-new', ...copy(b.no, { ...common, mode: 'items', wh: c.wh(wh), glines: c.lines(lines), adj }) }
      }
      if (!costs.length) throw gone()
      const accounts = [...new Set(costs.map(l => l.account))]
      for (const l of costs) if (l.account !== accounts[0]) c.say(tf('{what}, {amt}: enter it on a bill of its own', { what: l.accountName ?? l.account ?? '', amt: num(l.net).toFixed(2) }))
      const mine = costs.filter(l => l.account === accounts[0])
      return { kind: 'bill-new', ...copy(b.no, { ...common, mode: 'expense', ...(c.account(accounts[0]!) ? { account: accounts[0] } : {}), net: round2(m.at(mine.reduce((s, l) => s + num(l.net) + num(l.docDiscount), 0))).toFixed(2), memo: mine[0]!.description || b.memo, adj }) }
    }
    case 'transfer': {
      const x = must(d.transfers.find(y => y.id === id))
      const lines = c.lines(x.lines, true).map(l => ({ sku: l.sku, qty: l.requested ?? l.qty, ...(l.desc ? { desc: l.desc } : {}) }))
      if (server && x.kind === 'request') return { kind: 'transfer-request-new', ...copy(x.no, { toWh: c.wh(x.toWh), fromWh: x.fromWh, reason: x.reason ?? '', lines }) }
      // stock may go to any branch, so only From has to be one of theirs
      const fromWh = c.wh(x.fromWh)
      return { kind: 'transfer-new', ...copy(x.no, { fromWh, ...(x.toWh !== fromWh ? { toWh: x.toWh } : {}), lines }) }
    }
    case 'ste': {
      const e = must((d.stockEntries ?? []).find(x => x.id === id))
      if (e.purpose === 'Stock Count') throw gone()
      return { kind: 'ste-new', purpose: e.purpose, ...copy(e.no, { wh: c.wh(e.wh), ...(c.account(e.account) ? { account: e.account } : {}), reason: e.reason, type: e.damageType ?? '', project: e.projectId ?? '',
        lines: c.lines(e.lines, true).map(l => ({ sku: l.sku, qty: l.qty, ...(l.cost && e.purpose === 'Material Receipt' ? { amount: l.cost } : {}), ...(l.desc ? { desc: l.desc } : {}) })) }) }
    }
    case 'lcv': {
      const l = must((d.landedCosts ?? []).find(x => x.id === id))
      c.say(t('the goods receipt it was for: choose the one these charges belong to'))
      return { kind: 'lcv-new', ...copy(l.no, { rno: '', sup: c.party('suppliers', l.supplierId), ref: '', method: l.method, charges: l.charges.map(x => ({ label: x.label, amount: String(x.amount), vat: x.vat })) }) }
    }
    case 'payment': {
      const p = must(d.payments.find(x => x.id === id)), inbound = p.kind === 'receipt'
      const form = { branchId: c.branch(p.branchId), ...(c.account(p.bankAccount) ? { bank: p.bankAccount } : {}), amt: p.amount.toFixed(2), ...(p.allocations.length ? {} : { onAccount: true }) }
      return inbound ? { kind: 'receipt-new', ...copy(p.no, { cust: c.party('customers', p.partyId), ...form }) } : { kind: 'supplier-pay', ...copy(p.no, { sup: c.party('suppliers', p.partyId), ...form }) }
    }
    case 'pdc': {
      const p = must((d.pdcs ?? []).find(x => x.id === id)), inbound = p.direction === 'in'
      let party = c.party(inbound ? 'customers' : 'suppliers', p.partyId)
      // a cheque settles open invoices or bills: with none left there is nothing for a new one to settle
      if (party && !(inbound ? d.invoices.some(i => i.customerId === party && invoiceBalance(i) > 0) : d.bills.some(b => b.supplierId === party && billBalance(b) > 0 && !b.hold))) {
        c.say(tf(inbound ? '{name} has no open invoices' : '{name} has no open bills', { name: (inbound ? d.customers : d.suppliers).find(x => x.id === party)?.name ?? party })); party = '' }
      return { kind: 'pdc-new', direction: p.direction, ...copy(p.no, { party, amount: p.amount.toFixed(2), bankName: p.bankName }) }
    }
    case 'journal': return copyJournal(id, ctx, c, copy)
    case 'claim': {
      const x = must((d.claims ?? []).find(y => y.id === id))
      return { kind: 'claim-new', ...copy(x.no, { empId: x.empId, lines: x.lines.filter(l => c.account(l.account)).map(l => ({ account: l.account, description: l.description, amount: String(l.amount), withVat: l.vat > 0 })) }) }
    }
    case 'bom': {
      const b = must((d.boms ?? []).find(x => x.id === id))
      return { kind: 'bom-new', ...copy(b.no, { ...(c.lines([b]).length ? { sku: b.sku } : {}), qty: String(b.qty), lines: c.lines(b.lines).map(l => ({ sku: l.sku, qty: String(l.qty) })), ops: b.operations.map(o => ({ name: o.name, minutes: String(o.minutes), rate: String(o.ratePerHour) })) }) }
    }
    case 'wo': {
      const w = must((d.workOrders ?? []).find(x => x.id === id)), bom = (d.boms ?? []).find(b => b.id === w.bomId)
      if (!bom?.active) c.say(t('its bill of materials is no longer in use'))
      return { kind: 'wo-new', ...copy(w.no, { ...(bom?.active ? { bomId: w.bomId } : {}), qty: String(w.qty), wh: c.wh(w.wh) }) }
    }
    case 'posting-draft': return copyDraft(await postingDraftOnServer(id), ctx, c, copy)
  }
  throw gone()
}

const plain = (ls: { sku: string; qty: string | number; description?: string; desc?: string }[]): Line[] => ls.map(l => { const desc = l.description ?? l.desc; return { sku: l.sku, qty: num(l.qty), ...(desc ? { desc } : {}) } })

type Copier = (no: string, form: Record<string, unknown>) => { copy: DocCopy }
interface JRow { docNo: string; narration: string; account: string; debit: string; credit: string; branchId: string; costCentre?: string | null; currency?: string | null; fxRate?: string | null; fxAmount?: string | null
  /** what was typed on the line: who, its own narration and its tax code; autoVat marks the VAT the server added for a line */
  partyId?: string | null; lineNarration?: string | null; taxCode?: string | null; autoVat?: boolean }
/** A manual journal, line by line as it was typed. The VAT lines the server added are left to it again. */
async function copyJournal(id: string, { data: d, server }: CopyCtx, c: ReturnType<typeof checker>, copy: Copier): Promise<DrawerSpec> {
  const amt = (n: number) => (n ? n.toFixed(2) : '')
  if (server) {
    const rows = await api<JRow[]>('GET', `/journals?ref=${encodeURIComponent(id)}&limit=500`), h = must(rows[0])
    const typed = rows.filter(r => !r.autoVat && c.account(r.account)), cc = [...new Set(typed.map(r => r.costCentre || ''))]
    const cur = h.currency && h.fxRate ? h.currency : ''
    const rate = cur ? rateOn(d, cur, today()) || num(h.fxRate) : 0
    const own = (r: JRow, v: string) => (num(v) ? (cur ? num(r.fxAmount) : num(v)) : 0)
    return { kind: 'journal-new', ...copy(h.docNo, { memo: h.narration, cc: cc.length === 1 ? cc[0] : '', branchId: c.branch(h.branchId), fxp: cur ? { currency: cur, rate: String(rate) } : { currency: currencyCode(), rate: '' },
      lines: typed.map(r => ({ account: r.account, debit: amt(own(r, r.debit)), credit: amt(own(r, r.credit)), ...(r.lineNarration && r.lineNarration !== h.narration ? { note: r.lineNarration } : {}), ...(r.partyId ? { party: r.partyId } : {}), ...(r.taxCode ? { tax: r.taxCode } : {}), ...(cc.length > 1 && r.costCentre ? { cc: r.costCentre } : {}) })) }) }
  }
  const j = must(d.journals.find(x => x.id === id))
  const fx = j.fx
  return { kind: 'journal-new', ...copy(j.no, { memo: j.memo, cc: j.costCentre ?? '', fxp: fx ? { currency: fx.currency, rate: String(rateOn(d, fx.currency, today()) || fx.rate) } : { currency: currencyCode(), rate: '' },
    lines: j.lines.map((l, i) => ({ l, own: fx?.lines[i] ?? l })).filter(x => c.account(x.l.account)).map(({ l, own }) => ({ account: l.account, debit: amt(own.debit), credit: amt(own.credit) })) }) }
}

/** What belongs to one document only, in the words the forms keep it: dates, references, batches, what it settles, what was read from its bill. */
const OWN = ['date', 'invDate', 'chequeDate', 'dn', 'ref', 'chequeNo', 'picked', 'ticked', 'typed', 'asAdvance', 'adv', 'riskReason', 'supTotal', 'aiRead', 'landed', 'shown', 'po', 'bq', 'bp', 'bt', 'bd', 'bcc', 'bextra', 'charges', 'spreadBy', 'adjPo', 'billDisc']
/** A posting draft keeps its own form: the copy opens with it, less what is that draft's alone. */
export function copyDraft(p: SPostingDraft & { form?: Record<string, unknown> }, { data: d }: CopyCtx, c: ReturnType<typeof checker>, copy: Copier): DrawerSpec {
  const f: Record<string, unknown> = Object.fromEntries(Object.entries(p.form ?? {}).filter(([k]) => !OWN.includes(k)))
  const landed = p.docType === 'landed_cost'
  for (const k of ['lines', 'glines']) if (Array.isArray(f[k]) && !['journal', 'expense_claim'].includes(p.docType))
    f[k] = c.lines(f[k] as (Line & { lot?: unknown; batches?: unknown })[]).map(({ lot: _lot, batches: _batches, ...l }) => l)
  for (const k of ['customerId', 'cust']) if (typeof f[k] === 'string') f[k] = c.party('customers', f[k])
  if (typeof f.sup === 'string') f.sup = c.party('suppliers', f.sup)
  if (typeof f.party === 'string') f.party = c.party(p.docType === 'purchase_return' || f.direction === 'out' ? 'suppliers' : 'customers', f.party)
  if (typeof f.wh === 'string') f.wh = c.wh(f.wh)
  if (typeof f.branchId === 'string') f.branchId = c.branch(f.branchId)
  const fxp = f.fxp as { currency: string; rate: string } | undefined
  if (fxp && fxp.currency !== currencyCode() && num(fxp.rate)) {
    const m = money(d, { currency: fxp.currency, rate: num(fxp.rate) }); f.fxp = m.fxp
    // a journal's lines are typed in the currency itself; the other forms keep AED
    if (p.docType !== 'journal') {
      for (const k of ['lines', 'glines']) if (Array.isArray(f[k])) f[k] = (f[k] as Line[]).map(l => (l.amount === undefined ? l : { ...l, amount: m.at(l.amount) }))
      if (!m.same) { if (f.discount) f.discount = text(m.at(num(f.discount))); f.roundOff = ''; const a = f.adj as { disc?: string } | undefined; if (a) f.adj = a.disc ? { disc: text(m.at(num(a.disc))) } : {} }
    }
  }
  if (landed) { f.charges = ((p.form?.charges ?? []) as Record<string, unknown>[]).map(x => ({ ...x, supplierInvoiceNo: '' })); f.rno = ''; c.say(t('the goods receipt it was for: choose the one these charges belong to')) }
  const made = copy(p.draftNo, f)
  switch (p.docType) {
    case 'invoice': return { kind: 'invoice-new', ...made }
    case 'delivery': return { kind: 'dn-new', ...made }
    case 'credit_note': return { kind: 'ret-direct', for: 'srn', ...made }
    case 'purchase_return': return { kind: 'ret-direct', for: 'prn', ...made }
    case 'grn': return { kind: 'grn-new', ...made }
    case 'bill': return { kind: 'bill-new', ...made }
    case 'receipt': return { kind: 'receipt-new', ...made }
    case 'supplier_payment': return { kind: 'supplier-pay', ...made }
    case 'journal': return { kind: 'journal-new', ...made }
    case 'pdc': return { kind: 'pdc-new', direction: f.direction === 'out' ? 'out' : 'in', ...made }
    case 'stock_entry': return { kind: 'ste-new', purpose: (f.purpose as 'Material Issue' | 'Material Receipt' | 'Damage') ?? 'Material Issue', ...made }
    case 'landed_cost': return { kind: 'lcv-new', ...made }
    case 'expense_claim': return { kind: 'claim-new', ...made }
  }
  throw gone()
}
