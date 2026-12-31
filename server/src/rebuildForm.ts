import type { Tx } from './db.js'
import { Decimal } from 'decimal.js'
import { lotsByLine, receiptMoves, type ReceivedLot } from './receiptLots.js'

/*
 * 27 Dec (client: "why i dont have edit option"): Edit on a posted document opens the form it was entered on. A document
 * posted before drafts, or while Process Setup had the draft switched off, kept no form, so it is written again here from
 * the document itself, in the shape its own screen saves. What a form cannot hold as it was posted (a foreign currency, an
 * invoice of a project, a service call or the till) is refused with the reason, never opened half filled.
 */
export interface Rebuilt { docType: string; path: string; payload: Record<string, unknown>; form: Record<string, unknown>; text: string }
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const D = (v: unknown) => new Decimal(String(v ?? 0) || 0)
const num = (v: unknown) => D(v).toNumber()
const str = (v: unknown) => D(v).toString()
const OTHER = 'The form it was entered on was not kept, and it cannot be filled in again from the document. Delete it and enter it again instead.'
const FOREIGN = 'It is in a foreign currency and the form it was entered on was not kept, so it cannot be opened again. Delete it and enter it again instead.'

/** One line's own unit, tax code and description, as the line editor keeps them. */
const lineOf = (l: R, price: unknown) => ({ sku: l.sku, qty: num(l.qty), amount: num(price), ...(l.uom_mix ? { mix: true } : l.uom && num(l.uom_factor) !== 1 ? { uom: l.uom } : {}),
  ...(l.tax_code ? { tax: l.tax_code } : {}), ...(l.description ? { desc: l.description } : {}), ...(l.cost_centre ? { cc: l.cost_centre } : {}) })
/** The discount % of a line, from its amount. */
const pctOf = (l: R, off: unknown) => { const g = D(l.qty).mul(l.unit_price); return g.gt(0) && D(off).gt(0) ? D(off).div(g).mul(100).toDecimalPlaces(4).toNumber() : 0 }
/** What a form over several documents keeps: each line's quantity, and the lines left off. */
const picks = (on: Map<string, Decimal>, all: string[]) => ({ qty: Object.fromEntries([...on].map(([k, q]) => [k, q.toString()])), offLines: all.filter(k => !on.has(k)) })
/** 29 Dec: the cost centre chosen on the document or its line. */
const ccOf = (r: R) => r.cost_centre ? { costCentre: r.cost_centre } : {}
const sumBy = (rows: R[], key: (r: R) => string) => { const m = new Map<string, Decimal>(); for (const r of rows) m.set(key(r), (m.get(key(r)) ?? D(0)).plus(r.qty)); return m }

export async function rebuildForm(tx: Tx, companyId: string, type: string, id: string): Promise<Rebuilt | { why: string }> {
  const q = async (sql: string, ...args: unknown[]) => (await tx.query<R>(sql, [companyId, ...args])).rows
  const day = `to_char(x.doc_date,'YYYY-MM-DD') AS day`
  const said = (ls: R[]) => ls.map(l => `${num(l.qty)} × ${l.sku ?? l.account ?? ''}`).join(', ')
  const orderLines = async (ids: string[]) => ids.length ? q(`SELECT doc_id, line_no, sku, qty, unit_price, discount, doc_discount, net, description FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id = ANY($2) ORDER BY doc_id, line_no`, ids) : []

  // the batches that went out on a delivery note's lines (27 Dec), as the forms and the posting take them
  const outOf = (l: R): { batchNo: string; qty: string; expiryDate?: string | null }[] | undefined => l.batches?.length ? l.batches.map((b: R) => ({ ...b, qty: str(b.qty) })) : undefined
  const withBatches = (l: R) => { const b = outOf(l); return b ? { batches: b } : {} }
  const formBatches = (ls: R[], key: (l: R) => string) => { const on = ls.filter(l => outOf(l)); return on.length ? { batches: Object.fromEntries(on.map(l => [key(l), outOf(l)!.map(b => ({ ...b, qty: num(b.qty) }))])) } : {} }

  if (type === 'sales_invoice') {
    const v = (await q(`SELECT x.*, ${day} FROM sales_invoice x WHERE x.company_id=$1 AND x.id=$2`, id))[0]
    if (!v) return { why: OTHER }
    if (v.currency) return { why: FOREIGN }
    if ((await q(`SELECT 1 FROM pos_sale WHERE company_id=$1 AND invoice_id=$2 UNION ALL SELECT 1 FROM project_bill WHERE company_id=$1 AND invoice_id=$2
        UNION ALL SELECT 1 FROM time_entry WHERE company_id=$1 AND invoice_id=$2 UNION ALL SELECT 1 FROM service_call WHERE company_id=$1 AND invoice_id=$2`, id)).length) return { why: OTHER }
    const ls = await q(`SELECT l.*, COALESCE(l.so_id, $3) AS so FROM sales_invoice_line l WHERE l.company_id=$1 AND l.invoice_id=$2 ORDER BY l.line_no`, id, v.so_id)
    if (!ls.length) return { why: OTHER }
    // sent out in the same posting as the invoice
    const deliver = (await q(`SELECT 1 FROM delivery_note n JOIN sales_invoice i ON i.company_id=n.company_id AND i.id=$2 AND i.posted_at=n.posted_at
        WHERE n.company_id=$1 AND (n.invoice_id=$2 OR n.id IN (SELECT delivery_id FROM delivery_invoice WHERE company_id=$1 AND invoice_id=$2))`, id)).length > 0
    // the batches sent with it: its own delivery notes, and the order's notes it billed
    const sentOut = deliver ? await q(`SELECT l.invoice_line_no, l.so_line_no, COALESCE(l.so_id, n.so_id) AS so, l.batches FROM delivery_note n JOIN sales_invoice i ON i.company_id=n.company_id AND i.id=$2 AND i.posted_at=n.posted_at
        JOIN delivery_note_line l ON l.company_id=n.company_id AND l.delivery_id=n.id
        WHERE n.company_id=$1 AND l.batches IS NOT NULL AND (n.invoice_id=$2 OR n.id IN (SELECT delivery_id FROM delivery_invoice WHERE company_id=$1 AND invoice_id=$2))`, id) : []
    for (const l of ls) l.batches = sentOut.find(x => x.invoice_line_no === l.line_no || (x.so_line_no != null && x.so === l.so && x.so_line_no === l.so_line_no))?.batches ?? l.batch_choice
    const docDisc = ls.reduce((t, l) => t.plus(l.doc_discount ?? 0), D(0))
    const adj = { disc: docDisc.gt(0) ? docDisc.toString() : '0', ro: str(v.round_off) }
    const ordered = ls.filter(l => l.so_line_no != null), extra = ls.filter(l => l.so_line_no == null)
    const line = (l: R) => { const pct = pctOf(l, l.discount); return { ...lineOf(l, l.unit_price), ...(pct ? { disc: pct } : {}), ...(outOf(l) ? { batches: outOf(l)!.map(b => ({ ...b, qty: num(b.qty) })) } : {}) } }
    const sos = [...new Set(ordered.map(l => l.so as string))]
    if (!sos.length) return { docType: 'invoice', path: '/sales-invoices', text: said(ls),
      payload: { customerId: v.customer_id, wh: v.wh, date: v.day, deliver, ...ccOf(v), lines: ls.map(l => ({ sku: l.sku, qty: str(l.qty), unitPrice: str(l.unit_price), ...withBatches(l), ...ccOf(l) })) },
      form: { customerId: v.customer_id, salesmanId: v.salesman_id ?? '', cc: v.cost_centre ?? '', invDate: v.day, saleType: v.sale_type ?? 'credit', wh: v.wh, lines: ls.map(line), discount: docDisc.gt(0) ? docDisc.toString() : '', roundOff: D(v.round_off).isZero() ? '' : str(v.round_off), riskReason: '' } }
    const of = await orderLines(sos)
    if (sos.length > 1) {
      if (extra.length) return { why: OTHER }
      const on = sumBy(ordered, l => `${l.so}:${l.so_line_no}`)
      return { docType: 'invoice', path: '/sales-orders/invoice-many', text: said(ls),
        payload: { date: v.day, deliver, orders: sos.map(so => ({ soId: so, lines: ordered.filter(l => l.so === so).map(l => ({ lineNo: l.so_line_no, qty: str(l.qty), ...(deliver ? withBatches(l) : {}) })) })) },
        form: { multi: true, cust: v.customer_id, picked: sos, ...(deliver ? formBatches(ordered, l => `${l.so}:${l.so_line_no}`) : {}), ...picks(on, of.map(l => `${l.doc_id}:${l.line_no}`)), date: v.day, vehicle: '', withGoods: deliver, adj } }
    }
    const on = sumBy(ordered, l => String(l.so_line_no))
    const inv: R = { qty: Object.fromEntries([...on].map(([k, x]) => [k, x.toString()])), price: {}, desc: {}, gone: Object.fromEntries(of.filter(l => !on.has(String(l.line_no))).map(l => [l.line_no, true])), extra: extra.map(line), adj, ...(deliver ? { withGoods: true, ...formBatches(ordered, l => String(l.so_line_no)) } : {}) }
    for (const l of ordered) {
      const o = of.find(x => x.line_no === l.so_line_no)
      if (!o) continue
      // a rate typed on the invoice is the price itself; at the order's own rate the line keeps the order's discounts
      if (!D(l.unit_price).eq(o.unit_price)) inv.price[l.so_line_no] = str(D(l.net).plus(l.doc_discount ?? 0).div(l.qty).toDecimalPlaces(4))
      if ((l.description ?? '') !== (o.description ?? '') && l.description) inv.desc[l.so_line_no] = l.description
    }
    return { docType: 'invoice', path: `/sales-orders/${sos[0]}/invoice`, text: said(ls), payload: { date: v.day, deliver, lines: ordered.map(l => ({ lineNo: l.so_line_no, qty: str(l.qty), ...(deliver ? withBatches(l) : {}) })) }, form: { from: 'so', fromId: sos[0], mode: 'inv', inv } }
  }

  if (type === 'delivery_note') {
    const v = (await q(`SELECT x.*, ${day} FROM delivery_note x WHERE x.company_id=$1 AND x.id=$2`, id))[0]
    if (!v) return { why: OTHER }
    const ls = await q(`SELECT l.*, COALESCE(l.so_id, $3) AS so FROM delivery_note_line l WHERE l.company_id=$1 AND l.delivery_id=$2`, id, v.so_id)
    if (v.invoice_id) return { docType: 'delivery', path: `/sales-invoices/${v.invoice_id}/deliver`, text: said(ls), payload: { date: v.day, lines: ls.map(l => ({ lineNo: l.invoice_line_no, qty: str(l.qty), ...withBatches(l) })) },
      form: { from: 'invoice', fromId: v.invoice_id, review: { qty: await zeros(q(`SELECT line_no FROM sales_invoice_line WHERE company_id=$1 AND invoice_id=$2`, v.invoice_id), sumBy(ls, l => String(l.invoice_line_no))), cost: {}, note: '', ...formBatches(ls, l => String(l.invoice_line_no)) } } }
    const sos = [...new Set(ls.map(l => l.so as string | null))]
    if (!ls.length || sos.some(s => !s) || ls.some(l => l.so_line_no == null)) return { why: OTHER }
    const of = await orderLines(sos as string[])
    if (sos.length > 1) return { docType: 'delivery', path: '/sales-orders/deliver-many', text: said(ls), payload: { date: v.day, vehicle: v.vehicle ?? '', orders: sos.map(so => ({ soId: so, lines: ls.filter(l => l.so === so).map(l => ({ lineNo: l.so_line_no, qty: str(l.qty), ...withBatches(l) })) })) },
      form: { multi: true, cust: v.customer_id, picked: sos, ...picks(sumBy(ls, l => `${l.so}:${l.so_line_no}`), of.map(l => `${l.doc_id}:${l.line_no}`)), date: v.day, vehicle: v.vehicle ?? '', withGoods: false, ...formBatches(ls, l => `${l.so}:${l.so_line_no}`) } }
    return { docType: 'delivery', path: `/sales-orders/${sos[0]}/deliver`, text: said(ls), payload: { date: v.day, lines: ls.map(l => ({ lineNo: l.so_line_no, qty: str(l.qty), ...withBatches(l) })) },
      form: { from: 'so', fromId: sos[0], mode: 'dn', review: { qty: await zeros(of, sumBy(ls, l => String(l.so_line_no))), cost: {}, note: '', ...formBatches(ls, l => String(l.so_line_no)) } } }
  }

  if (type === 'goods_receipt') {
    const v = (await q(`SELECT x.*, ${day} FROM goods_receipt x WHERE x.company_id=$1 AND x.id=$2`, id))[0]
    if (!v) return { why: OTHER }
    const ls = await q(`SELECT l.*, COALESCE(l.po_id, $3) AS po FROM goods_receipt_line l WHERE l.company_id=$1 AND l.receipt_id=$2`, id, v.po_id)
    // the batches each line came in with
    const ordered = ls.filter(l => l.po_line_no != null), extra = ls.filter(l => l.po_line_no == null)
    if (!ls.length) return { why: OTHER }
    const got = new Map<R, ReceivedLot[]>()
    for (const [key, moves] of await receiptMoves(tx, companyId, [id])) {
      const mine = ls.filter(l => `${id}|${l.sku}` === key), split = lotsByLine(mine.map(l => l.qty), moves)
      if (!split) return { why: OTHER }
      mine.forEach((l, i) => got.set(l, split[i]!))
    }
    const lot = (l: R) => {
      const all = got.get(l) ?? []
      const [first, ...more] = all.map(b => ({ batch: b.batchNo, ...(b.mfgDate ? { mfg: b.mfgDate } : {}), ...(b.expiryDate ? { expiry: b.expiryDate } : {}), ...(all.length > 1 ? { qty: str(b.qty) } : {}) }))
      return first && { ...first, ...(more.length ? { more } : {}) }
    }
    const pos = [...new Set(ordered.map(l => l.po as string))]
    const editor = extra.map(l => { const b = lot(l); return { ...lineOf(l, l.unit_cost), ...(b ? { lot: b } : {}) } })
    if (!pos.length) return { docType: 'grn', path: '/goods-receipts', text: said(ls), payload: { supplierId: v.supplier_id, wh: v.wh, lines: ls.map(l => ({ sku: l.sku, qty: str(l.qty), unitCost: str(l.unit_cost) })) },
      form: { sup: v.supplier_id, wh: v.wh, dn: v.delivery_note ?? '', lines: editor } }
    const of = await q(`SELECT po_id, line_no, sku FROM purchase_order_line WHERE company_id=$1 AND po_id = ANY($2) ORDER BY po_id, line_no`, pos)
    if (pos.length > 1) {
      if (extra.length) return { why: OTHER }
      return { docType: 'grn', path: '/goods-receipts', text: said(ls), payload: { deliveryNote: v.delivery_note ?? '', lines: ordered.map(l => ({ poId: l.po, lineNo: l.po_line_no, qty: str(l.qty) })) },
        form: { multi: true, sup: v.supplier_id, picked: pos, ...picks(sumBy(ordered, l => `${l.po}:${l.po_line_no}`), of.map(l => `${l.po_id}:${l.line_no}`)), dn: v.delivery_note ?? '',
          lots: Object.fromEntries(ordered.flatMap(l => { const b = lot(l); return b ? [[`${l.po}:${l.po_line_no}`, b]] : [] })) } }
    }
    return { docType: 'grn', path: `/purchase-orders/${pos[0]}/receive`, text: said(ls), payload: { lines: ordered.map(l => ({ lineNo: l.po_line_no, qty: str(l.qty) })) },
      form: { from: 'po', fromId: pos[0], review: { qty: await zeros(of, sumBy(ordered, l => String(l.po_line_no))), cost: {}, note: v.delivery_note ?? '' }, lots: Object.fromEntries(ordered.flatMap(l => { const b = lot(l); return b ? [[l.sku, b]] : [] })), extra: editor } }
  }

  if (type === 'purchase_bill') {
    const v = (await q(`SELECT x.*, ${day} FROM purchase_bill x WHERE x.company_id=$1 AND x.id=$2`, id))[0]
    if (!v) return { why: OTHER }
    if (v.currency) return { why: FOREIGN }
    const ls = await q(`SELECT l.*, COALESCE(l.po_id, $3) AS po FROM purchase_bill_line l WHERE l.company_id=$1 AND l.bill_id=$2 ORDER BY l.line_no`, id, v.po_id)
    const adj = { disc: str(ls.reduce((t, l) => t.plus(l.doc_discount ?? 0), D(0))), ro: str(v.round_off) }
    const common = { supplierId: v.supplier_id, supplierInvoiceNo: v.supplier_invoice_no, date: v.day }
    const byKey = (key: (l: R) => string, val: (l: R) => unknown) => Object.fromEntries(ls.map(l => [key(l), str(val(l))]))
    const text = [v.supplier_invoice_no, said(ls)].join(' · ')
    if (ls.length && ls.every(l => l.receipt_id) && new Set(ls.map(l => l.receipt_id)).size === 1) {
      const all = await q(`SELECT line_no FROM goods_receipt_line WHERE company_id=$1 AND receipt_id=$2 AND line_no IS NOT NULL`, ls[0]!.receipt_id)
      return { docType: 'bill', path: '/purchase-bills', text, payload: { ...common, lines: ls.map(l => ({ receiptId: l.receipt_id, receiptLineNo: l.receipt_line_no, qty: str(l.qty) })) },
        form: { from: 'grn', fromId: ls[0]!.receipt_id, ref: v.supplier_invoice_no, qty: { ...Object.fromEntries(all.map(l => [l.line_no, '0'])), ...byKey(l => String(l.receipt_line_no), l => l.qty) }, price: byKey(l => String(l.receipt_line_no), l => l.unit_price), adj } }
    }
    const pos = [...new Set(ls.map(l => l.po as string | null))]
    if (ls.length && ls.every(l => l.po && l.po_line_no != null && l.sku)) {
      const of = await q(`SELECT po_id, line_no, unit_price FROM purchase_order_line WHERE company_id=$1 AND po_id = ANY($2) ORDER BY po_id, line_no`, pos)
      // only a price that is not the order's is said, so the order's own discounts still come over
      const changed = ls.filter(l => { const o = of.find(x => x.po_id === l.po && x.line_no === l.po_line_no); return o && !D(o.unit_price).eq(l.unit_price) })
      const payload = { ...common, ...(pos.length === 1 ? { poId: pos[0] } : { poIds: pos }), lines: ls.map(l => ({ ...(pos.length > 1 ? { poId: l.po } : {}), poLineNo: l.po_line_no, qty: str(l.qty), unitPrice: str(l.unit_price), ...ccOf(l) })), ...ccOf(v) }
      if (pos.length > 1) return { docType: 'bill', path: '/purchase-bills', text, payload, form: { multi: true, sup: v.supplier_id, picked: pos, ...picks(sumBy(ls, l => `${l.po}:${l.po_line_no}`), of.map(l => `${l.po_id}:${l.line_no}`)),
        price: Object.fromEntries(changed.map(l => [`${l.po}:${l.po_line_no}`, str(l.unit_price)])), ref: v.supplier_invoice_no, date: v.day, adj } }
      return { docType: 'bill', path: '/purchase-bills', text, payload, form: { mode: 'po', billCc: v.cost_centre ?? '', bcc: Object.fromEntries(ls.filter(l => l.cost_centre).map(l => [l.po_line_no, l.cost_centre])), branchId: v.branch_id, po: pos[0], ref: v.supplier_invoice_no, date: v.day, sup: v.supplier_id, memo: v.notes ?? '',
        bq: { ...Object.fromEntries(of.map(l => [l.line_no, '0'])), ...byKey(l => String(l.po_line_no), l => l.qty) }, bp: Object.fromEntries(changed.map(l => [l.po_line_no, str(l.unit_price)])), bt: Object.fromEntries(ls.map(l => [l.po_line_no, l.tax_code])), bd: {}, bextra: [], charges: [], spreadBy: 'value', adjPo: adj } }
    }
    const one = ls[0]
    if (ls.length === 1 && one!.account && !one!.sku) return { docType: 'bill', path: '/purchase-bills', text, payload: { ...common, ...ccOf({ cost_centre: one!.cost_centre ?? v.cost_centre }), branchId: v.branch_id, lines: [{ account: one!.account, qty: str(one!.qty), unitPrice: str(one!.unit_price) }] },
      form: { mode: 'expense', billCc: one!.cost_centre ?? v.cost_centre ?? '', branchId: v.branch_id, sup: v.supplier_id, ref: v.supplier_invoice_no, date: v.day, account: one!.account, net: str(D(one!.net).plus(one!.doc_discount ?? 0)), memo: one!.description || v.notes || '', adj } }
    return { why: OTHER }
  }

  if (type === 'customer_receipt' || type === 'supplier_payment') {
    const inbound = type === 'customer_receipt', doc = inbound ? 'invoice_id' : 'bill_id', party = inbound ? 'customer_id' : 'supplier_id'
    const v = (await q(`SELECT x.*, ${day} FROM ${type} x WHERE x.company_id=$1 AND x.id=$2`, id))[0]
    if (!v) return { why: OTHER }
    if (v.currency) return { why: FOREIGN }
    const al = await q(`SELECT ${doc} AS doc, amount FROM ${inbound ? 'customer_receipt_allocation' : 'supplier_payment_allocation'} WHERE company_id=$1 AND ${inbound ? 'receipt_id' : 'payment_id'}=$2`, id)
    const kept = { branchId: v.branch_id, bank: v.bank_account, date: v.day, ref: v.reference ?? '', ticked: al.map(a => a.doc), typed: Object.fromEntries(al.map(a => [a.doc, str(a.amount)])), amt: D(v.amount).toFixed(2), asAdvance: D(v.advance).gt(0), onAccount: !al.length }
    return { docType: inbound ? 'receipt' : 'supplier_payment', path: inbound ? '/customer-receipts' : '/supplier-payments', text: v.reference ?? '',
      payload: { [inbound ? 'customerId' : 'supplierId']: v[party], date: v.day, bankAccount: v.bank_account, amount: str(v.amount), ...(al.length ? {} : { branchId: v.branch_id }), allocations: al.map(a => ({ [inbound ? 'invoiceId' : 'billId']: a.doc, amount: str(a.amount) })) },
      form: { ...(inbound ? { cust: v[party] } : { sup: v[party] }), ...kept } }
  }
  return { why: OTHER }
}

/** Every line of the source document: the quantity on this one, and 0 where it took none (left out, the form would offer it all). */
async function zeros(all: R[] | Promise<R[]>, on: Map<string, Decimal>): Promise<Record<string, number>> {
  return { ...Object.fromEntries((await all).map(l => [String(l.line_no), 0])), ...Object.fromEntries([...on].map(([k, x]) => [k, x.toNumber()])) }
}
