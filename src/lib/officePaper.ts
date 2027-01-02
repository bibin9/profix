/* 26 Dec ("add the company logo in every document"): the documents that had no printed page of their own, on the same A4 design,
   heading and logo as the invoice: to suppliers (request for quotation, debit note, payment voucher) and for the office (goods
   receipt, bill, journal, stock entry, material request, cheque, advance, payslip). They open in the same viewer.
   Stock documents carry quantities only, as the storekeeper who prints them may not see costs. */
import { billPoIds } from './accounting'
import type { BillLineRow } from './payDue'
import type { Paper, PaperCol, PaperParty, PaperRow } from './customerPaper'
import type { PaperView } from './paperView'
import { itemPic } from './itemPic'
import { ITEM_DETAILS, aed, customerOf, dmy, fact, itemNotes, paperParty, paperSeller, qtyPrint } from './printDoc'
import { amountInWords } from './trade'
import type { Bill, Data, GoodsReceiptDoc, ManualJournal, Payment, PDC, PayrollLine, PayrollRun, PurchaseReturn, StockEntry, Transfer } from './types'

const supplierOf = (d: Data, id: string) => d.suppliers.find(x => x.id === id) ?? d.inactiveSuppliers?.find(x => x.id === id)
const whOf = (d: Data, id: string) => d.warehouses.find(w => w.id === id)?.name ?? ''
const userOf = (d: Data, id?: string) => d.users.find(u => u.id === id)?.name ?? ''
const accountOf = (d: Data, code?: string) => { const a = d.accounts.find(x => x.code === code); return a ? `${a.code} · ${a.name}` : code ?? '' }
const itemOf = (d: Data, sku: string) => d.items.find(x => x.sku === sku) ?? d.inactiveItems?.find(x => x.sku === sku)
const curOf = (d: Data) => d.company.currency || 'AED'
const r2 = (n: number) => Math.round(n * 100) / 100
/** A place or a person of our own in the party's box: only a name, and what is under it. */
const own = (label: [string, string], name: string, address: string[] = []): PaperParty => ({ label, name, attn: '', phone: '', email: '', address, trn: '', own: true })
const seller = (d: Data): Paper['seller'] => ({ ...paperSeller(d, false), terms: undefined })
const NO: PaperCol = { key: 'no', label: '#', optional: true }, ITEM: PaperCol = { key: 'item', label: 'Item', ar: 'الصنف' }
const num = (key: string, label: string, ar?: string): PaperCol => ({ key, label, ar, num: true })
const itemRow = (d: Data, i: number, l: { sku: string; qty: number; desc?: string; uom?: string; mix?: boolean }, cells: Record<string, string> = {}): PaperRow => {
  const it = itemOf(d, l.sku)
  return { line: l.sku, ...itemPic(it), cells: { no: String(i + 1), item: it?.name ?? l.sku, qty: qtyPrint(it, l), ...cells }, notes: itemNotes(it, l.sku, l.desc) }
}
const words = (d: Data, n: number) => curOf(d) === 'AED' && n > 0 ? { words: amountInWords(n) } : {}
const view = (file: string, make: (d: Data) => Omit<Paper, 'seller' | 'office'>): PaperView => ({ file, make: d => ({ ...make(d), seller: seller(d), office: true }) })
const SIGN = { made: fact('Prepared by', ''), ok: { ...fact('Authorised signatory', ''), image: true }, got: fact('Received by (name, signature, date)', ''), approved: { label: 'Approved by', ar: 'اعتمده' } }

/** What suppliers are asked to quote for. No supplier, price or comparison is on it: the same page goes to each of them. */
export const rfqView = (r: { no: string; date: string; dueDate: string; wh: string; whName?: string; lines: { sku: string; qty: number; desc?: string }[] }): PaperView => view(r.no, d => ({
  kind: 'rfq', title: ['Request for Quotation', 'طلب عرض أسعار'], no: r.no, party: own(['Deliver to', 'التسليم إلى'], r.whName || whOf(d, r.wh), [d.company.address]),
  facts: [fact('Date', dmy(r.date)), { label: 'Quote by', ar: 'آخر موعد للعرض', value: dmy(r.dueDate) }], cols: [NO, ITEM, num('qty', 'Qty', 'الكمية'), num('price', 'Your unit price', 'سعر الوحدة'), num('lead', 'Delivery days', 'أيام التسليم')], details: ITEM_DETAILS,
  rows: r.lines.map((l, i) => itemRow(d, i, l)), totals: [], message: `Please quote your best price and delivery time by ${dmy(r.dueDate)}, with ${r.no} on your quotation.`, signatures: [SIGN.made, SIGN.ok] }))

/** The debit note that goes with goods sent back to a supplier. */
export const debitNoteView = (r: PurchaseReturn): PaperView => view(r.debitNoteNo || r.no, d => {
  const cur = curOf(d), po = d.pos.find(p => p.id === r.poId), bill = d.bills.find(b => b.id === r.billId), ro = r.roundOff ?? 0
  // in the currency of the bill or order it returns, as on its screen
  const fx = bill?.fx ?? po?.fx, inFx = fx ? { sub: `${fx.currency} ${aed(r2(r.total / fx.rate))}` } : {}
  return { kind: 'debit-note', title: ['Debit Note', 'إشعار مدين'], no: r.debitNoteNo || r.no, party: paperParty(supplierOf(d, r.supplierId), 'Supplier'),
    facts: [fact('Date', dmy(r.date)), fact('Currency', fx?.currency ?? cur), ...(fx ? [{ label: 'Exchange rate', value: `1 ${fx.currency} = ${cur} ${fx.rate}` }] : []), { label: 'Return note', value: r.no }, { label: 'Purchase order', ar: 'أمر الشراء', value: po?.no ?? '' }, { label: 'Your invoice', value: bill?.supplierRef ?? '' }, { label: 'Reason', ar: 'السبب', value: r.reason }],
    summary: { label: 'Debit to your account', value: `${cur} ${aed(r.total)}`, ...inFx }, cols: [NO, ITEM, num('qty', 'Qty', 'الكمية'), num('price', 'Unit price', 'سعر الوحدة'), num('net', `Net (${cur})`, 'الصافي')], details: ITEM_DETAILS,
    rows: r.lines.map((l, i) => itemRow(d, i, l, { price: aed(l.cost), net: aed(r2(l.qty * l.cost)) })),
    totals: [...(r.docDiscount ? [{ label: 'Discount given back', value: `−${cur} ${aed(r.docDiscount)}` }] : []), fact('Total excluding VAT', `${cur} ${aed(r.net)}`), fact('VAT', `${cur} ${aed(r.vat)}`), ...(ro ? [fact('Round off', `${ro < 0 ? '−' : '+'}${cur} ${aed(Math.abs(ro))}`)] : []), { ...fact('Total including VAT', `${cur} ${aed(r.total)}`), strong: true, id: 'paper-total', ...inFx }],
    ...words(d, r.total), signatures: [SIGN.made, SIGN.ok] }
})

/** What came in and into which store, signed by both ends. Quantities only. */
export const goodsReceiptView = (g: GoodsReceiptDoc): PaperView => view(g.no, d => ({
  kind: 'goods-receipt', title: ['Goods Receipt Note', 'إشعار استلام بضاعة'], no: g.no, party: paperParty(supplierOf(d, g.supplierId), 'Supplier'),
  facts: [fact('Date', dmy(g.date)), { label: 'Received into', value: whOf(d, g.wh) }, { label: g.orders ? 'Purchase orders' : 'Purchase order', ar: 'أمر الشراء', value: g.orders ? g.orders.map(o => o.docNo).join(', ') : d.pos.find(p => p.id === g.poId)?.no ?? '' }, { label: 'Supplier delivery note', value: g.deliveryNote }],
  cols: [NO, ITEM, ...(g.orders ? [{ key: 'po', label: 'Purchase order' }] : []), num('qty', 'Qty received', 'الكمية المستلمة')], details: ITEM_DETAILS,
  rows: g.lines.map((l, i) => itemRow(d, i, { sku: l.sku, qty: l.qty, desc: l.description, uom: l.uom, mix: l.mix }, { po: l.poNo ?? '' })), totals: [], signatures: [{ label: 'Delivered by', ar: 'سلّمه' }, SIGN.got] }))

/** The supplier's bill as it is in the books. */
export const billView = (b: Bill, rows: BillLineRow[]): PaperView => view(b.no, d => {
  const cur = curOf(d), ro = b.roundOff ?? 0, left = r2(b.total - b.paid - (b.credits ?? 0) - (b.advanceRecovered ?? 0))
  return { kind: 'bill', title: ['Purchase Bill', 'فاتورة مشتريات'], no: b.no, party: paperParty(supplierOf(d, b.supplierId), 'Supplier'),
    facts: [fact('Date', dmy(b.date)), fact('Due date', dmy(b.dueDate)), { label: 'Supplier invoice', ar: 'فاتورة المورد', value: b.supplierRef }, { label: 'Purchase order', ar: 'أمر الشراء', value: billPoIds(b).map(id => d.pos.find(p => p.id === id)?.no ?? '').filter(Boolean).join(', ') }, { label: 'Branch', ar: 'الفرع', value: d.branches.find(x => x.id === b.branchId)?.name ?? '' }, ...(b.fx ? [{ label: 'Exchange rate', value: `1 ${b.fx.currency} = ${cur} ${b.fx.rate}` }] : [])],
    summary: { label: 'Bill total', ar: 'الإجمالي', value: `${cur} ${aed(b.total)}`, sub: left > 0.004 ? `Still to pay ${cur} ${aed(left)}` : 'Paid in full' },
    cols: [NO, { ...ITEM, label: 'Item or account' }, num('qty', 'Qty', 'الكمية'), num('price', 'Unit price', 'سعر الوحدة'), num('net', 'Net', 'الصافي'), num('vat', 'VAT', 'الضريبة'), num('total', `Total (${cur})`, 'الإجمالي')], details: ITEM_DETAILS,
    rows: rows.map((l, i) => { const money = { price: aed(l.price), net: aed(l.net), vat: aed(l.vat), total: aed(r2(l.net + l.vat)) }
      return l.sku ? itemRow(d, i, { sku: l.sku, qty: l.qty, desc: l.desc, uom: l.uom, mix: l.mix }, money) : { cells: { no: String(i + 1), item: l.account ? accountOf(d, l.account) : l.label, qty: String(l.qty), ...money }, notes: [{ key: 'description', text: l.note ?? '' }] } }),
    empty: 'No lines on this document.',
    totals: [...(b.docDiscount ? [fact('Total before discount', `${cur} ${aed(r2(b.net + b.docDiscount))}`), fact('Total discount', `−${cur} ${aed(b.docDiscount)}`)] : []), fact('Total excluding VAT', `${cur} ${aed(b.net)}`), fact('VAT', `${cur} ${aed(b.vat)}`), ...(ro ? [fact('Round off', `${ro < 0 ? '−' : '+'}${cur} ${aed(Math.abs(ro))}`)] : []),
      { ...fact('Total including VAT', `${cur} ${aed(b.total)}`), strong: true, id: 'paper-total', ...(b.fx ? { sub: `${b.fx.currency} ${aed(b.fx.total ?? r2(b.total / b.fx.rate))}` } : {}) }],
    ...words(d, b.total), message: b.memo, signatures: [SIGN.made, SIGN.approved] }
})

/** A payment to a supplier, with the bills it settles. */
export const paymentVoucherView = (p: Payment): PaperView => view(p.no, d => {
  const cur = curOf(d), used = r2(p.allocations.reduce((t, a) => t + a.amount, 0)), left = r2(p.amount - used), foreign = p.fx && p.fx.currency !== cur ? p.fx : undefined
  return { kind: 'payment-voucher', title: ['Payment Voucher', 'سند صرف'], no: p.no, party: paperParty(supplierOf(d, p.partyId), 'Supplier'),
    facts: [fact('Date', dmy(p.date)), fact('Currency', foreign?.currency ?? cur), { label: 'Paid from', value: d.accounts.find(a => a.code === p.bankAccount)?.name ?? '' }, fact('Reference', p.ref), ...(foreign ? [{ label: 'Exchange rate', value: `1 ${foreign.currency} = ${cur} ${foreign.rate}` }] : []), ...(p.reversed ? [{ label: 'Status', value: 'Reversed' }] : [])],
    summary: { label: 'Amount paid', ar: 'المبلغ المدفوع', value: `${cur} ${aed(p.amount)}`, ...(foreign ? { sub: `${foreign.currency} ${aed(foreign.amount)}` } : {}) },
    cols: [{ key: 'doc', label: 'Bill', ar: 'الفاتورة' }, { key: 'ref', label: 'Supplier invoice', optional: true }, { key: 'date', label: 'Bill date', ar: 'التاريخ', optional: true }, { ...num('total', 'Bill total', 'الإجمالي'), optional: true }, num('paid', `Paid now (${cur})`, 'المدفوع')],
    rows: p.allocations.map(a => { const b = d.bills.find(x => x.id === a.docId); return { cells: { doc: b?.no ?? '', ref: b?.supplierRef ?? '', date: b ? dmy(b.date) : '', total: b ? aed(b.total) : '', paid: aed(a.amount) } } }),
    empty: 'Paid in advance: set off against the next bill.',
    totals: [...(p.allocations.length ? [{ label: 'Set against bills', value: `${cur} ${aed(used)}` }] : []), ...(left > 0.005 ? [{ label: 'Paid in advance', value: `${cur} ${aed(left)}` }] : []), { label: 'Total paid', ar: 'الإجمالي', value: `${cur} ${aed(p.amount)}`, strong: true, id: 'paper-total' }],
    ...words(d, p.amount), signatures: [SIGN.made, SIGN.ok, SIGN.got] }
})

export const journalView = (j: ManualJournal): PaperView => view(j.no, d => {
  const cur = curOf(d), dr = r2(j.lines.reduce((t, l) => t + l.debit, 0)), cr = r2(j.lines.reduce((t, l) => t + l.credit, 0)), amount = (n: number) => n ? aed(n) : ''
  const foreign = (i: number) => { const l = j.fx?.lines[i]; return l ? `\n${j.fx!.currency} ${aed(l.debit || l.credit)}` : '' }
  const fxSum = (k: 'debit' | 'credit') => j.fx ? `\n${j.fx.currency} ${aed(r2(j.fx.lines.reduce((t, l) => t + l[k], 0)))}` : ''
  return { kind: 'journal', title: ['Journal Voucher', 'قيد يومية'], no: j.no, party: own(['Narration', 'البيان'], j.memo),
    facts: [fact('Date', dmy(j.date)), fact('Currency', j.fx?.currency ?? cur), ...(j.fx ? [{ label: 'Exchange rate', value: `1 ${j.fx.currency} = ${cur} ${j.fx.rate}` }] : []), { label: 'Cost centre', value: j.costCentre ?? '' }],
    cols: [NO, { key: 'account', label: 'Account', ar: 'الحساب' }, num('debit', `Debit (${cur})`, 'مدين'), num('credit', `Credit (${cur})`, 'دائن')],
    rows: [...j.lines.map((l, i) => ({ cells: { no: String(i + 1), account: accountOf(d, l.account), debit: amount(l.debit) + (l.debit ? foreign(i) : ''), credit: amount(l.credit) + (l.credit ? foreign(i) : '') } })), { strong: true, cells: { account: 'Total', debit: aed(dr) + fxSum('debit'), credit: aed(cr) + fxSum('credit') } }],
    totals: [], ...words(d, dr), signatures: [SIGN.made, SIGN.approved] }
})

const ENTRY: Record<StockEntry['purpose'], [string, string]> = { 'Material Issue': ['Material Issue Note', 'إذن صرف مواد'], 'Material Receipt': ['Material Receipt Note', 'إذن استلام مواد'], 'Stock Count': ['Stock Count Sheet', 'محضر جرد'], Damage: ['Damaged Stock Note', 'محضر مواد تالفة'] }
export const stockEntryView = (e: StockEntry): PaperView => view(e.no, d => {
  const count = e.purpose === 'Stock Count', unit = (sku: string) => itemOf(d, sku)?.uom ?? ''
  return { kind: 'stock-entry', title: ENTRY[e.purpose] ?? [e.purpose, ''], no: e.no, party: own(['Warehouse', 'المستودع'], whOf(d, e.wh)),
    facts: [fact('Date', dmy(e.date)), { label: 'Entered by', value: userOf(d, e.by) }, { label: 'Reason', ar: 'السبب', value: [e.damageType, e.reason].filter(Boolean).join(' · ') }, { label: 'Project', ar: 'المشروع', value: e.projectId ? e.projectName ?? (d.projects ?? []).find(p => p.id === e.projectId)?.name ?? '' : '' }],
    cols: [NO, ITEM, ...(count ? [num('book', 'In the system'), num('counted', 'Counted', 'المعدود')] : []), num('qty', count ? 'Difference' : 'Qty', count ? 'الفرق' : 'الكمية')], details: ITEM_DETAILS,
    rows: e.lines.map((l, i) => itemRow(d, i, l, count ? { book: `${l.book ?? 0} ${unit(l.sku)}`, counted: `${l.counted ?? 0} ${unit(l.sku)}`, qty: `${l.qty > 0 ? '+' : ''}${l.qty}` } : {})), totals: [], signatures: [SIGN.made, count ? SIGN.approved : SIGN.got] }
})

export const materialRequestView = (m: { no: string; date: string; neededBy: string; whName: string; purpose: string; by: string; status: string; lines: { sku: string; qty: number; desc?: string }[] }): PaperView => view(m.no, d => ({
  kind: 'material-request', title: ['Material Request', 'طلب مواد'], no: m.no, party: own(['Needed at', 'مطلوب في'], m.whName),
  facts: [fact('Date', dmy(m.date)), { label: 'Needed by', ar: 'مطلوب بتاريخ', value: dmy(m.neededBy) }, { label: 'Requested by', ar: 'طلبه', value: m.by }, { label: 'What for', value: m.purpose }, { label: 'Status', value: m.status }],
  cols: [NO, ITEM, num('qty', 'Qty requested', 'الكمية المطلوبة')], details: ITEM_DETAILS, rows: m.lines.map((l, i) => itemRow(d, i, l)), totals: [], signatures: [{ label: 'Requested by', ar: 'طلبه' }, SIGN.approved] }))

/** A post-dated cheque taken from a customer (our receipt for it) or given to a supplier. */
export const chequeView = (c: PDC): PaperView => { const inward = c.direction === 'in'; return { ...(inward ? { customerId: c.partyId } : {}), ...view(c.no, d => {
  const cur = curOf(d), docs = c.allocations.map(a => ({ a, doc: (inward ? d.invoices : d.bills).find(x => x.id === a.docId) }))
  return { kind: inward ? 'cheque-received' : 'cheque-issued', title: inward ? ['Cheque Receipt', 'إيصال استلام شيك'] : ['Cheque Payment Voucher', 'سند صرف بشيك'], no: c.no,
    party: inward ? paperParty(customerOf(d, c.partyId), 'Received from') : paperParty(supplierOf(d, c.partyId), 'Supplier'),
    facts: [{ ...fact('Date', dmy(c.receivedOn)), label: inward ? 'Received on' : 'Issued on' }, { label: 'Cheque date', ar: 'تاريخ الشيك', value: dmy(c.chequeDate) }, { label: 'Cheque number', ar: 'رقم الشيك', value: c.chequeNo }, { label: 'Drawn on', ar: 'البنك', value: c.bankName }, { label: 'Status', value: c.status }],
    summary: { label: 'Cheque amount', ar: 'مبلغ الشيك', value: `${cur} ${aed(c.amount)}`, sub: `Dated ${dmy(c.chequeDate)}` },
    cols: [{ key: 'doc', label: inward ? 'Invoice' : 'Bill', ar: 'الفاتورة' }, { key: 'date', label: 'Date', ar: 'التاريخ', optional: true }, num('paid', `Amount (${cur})`, 'المبلغ')],
    rows: docs.map(({ a, doc }) => ({ cells: { doc: doc?.no ?? '', date: doc ? dmy(doc.date) : '', paid: aed(a.amount) } })), empty: 'Kept on account.',
    totals: [{ label: 'Cheque amount', ar: 'الإجمالي', value: `${cur} ${aed(c.amount)}`, strong: true, id: 'paper-total' }], ...words(d, c.amount), ...(inward ? { message: 'Cheques are subject to clearance.' } : {}), signatures: inward ? [SIGN.made, SIGN.ok] : [SIGN.made, SIGN.ok, SIGN.got] }
}) } }

/** Money taken before an invoice, or paid before a bill. */
export const advanceView = (side: 'customer' | 'supplier', a: { no: string; date: string; partyId: string; amount: number; left: number; bankAccount: string; order?: string; vat?: number; ref?: string; note?: string; uses: { doc: string; date: string; amount: number }[] }): PaperView => { const cust = side === 'customer'; return { ...(cust ? { customerId: a.partyId } : {}), ...view(a.no, d => {
  const cur = curOf(d)
  return { kind: cust ? 'advance-receipt' : 'advance-payment', title: cust ? ['Advance Receipt', 'سند قبض دفعة مقدمة'] : ['Advance Payment Voucher', 'سند صرف دفعة مقدمة'], no: a.no, party: cust ? paperParty(customerOf(d, a.partyId), 'Received from') : paperParty(supplierOf(d, a.partyId), 'Supplier'),
    facts: [fact('Date', dmy(a.date)), fact('Currency', cur), { label: cust ? 'Received into' : 'Paid from', value: d.accounts.find(x => x.code === a.bankAccount)?.name ?? '' }, { label: cust ? 'Sales order' : 'Purchase order', value: a.order ?? '' }, fact('Reference', a.ref ?? ''), ...(a.vat ? [{ label: 'VAT inside', value: `${cur} ${aed(a.vat)}` }] : [])],
    summary: { label: cust ? 'Amount received' : 'Amount paid', value: `${cur} ${aed(a.amount)}`, sub: `Not used yet ${cur} ${aed(a.left)}` },
    cols: [{ key: 'doc', label: cust ? 'Invoice' : 'Bill', ar: 'الفاتورة' }, { key: 'date', label: 'Date', ar: 'التاريخ' }, num('paid', `Set against it (${cur})`, 'المبلغ')], rows: a.uses.map(u => ({ cells: { doc: u.doc, date: dmy(u.date), paid: aed(u.amount) } })),
    empty: cust ? 'Kept on your account as an advance, for your next invoice.' : 'Paid in advance: set off against the next bill.',
    totals: [{ label: cust ? 'Total received' : 'Total paid', ar: 'الإجمالي', value: `${cur} ${aed(a.amount)}`, strong: true, id: 'paper-total' }], ...words(d, a.amount), message: a.note, signatures: cust ? [SIGN.made, SIGN.ok] : [SIGN.made, SIGN.ok, SIGN.got] }
}) } }

export const payslipView = (r: PayrollRun, l: PayrollLine, month: string): PaperView => { const file = `Payslip-${l.empId}-${r.month}`; return view(file, d => {
  const cur = curOf(d), e = d.employees.find(x => x.id === l.empId)
  const pay: [string, number][] = [['Basic salary', l.basic], ['Housing allowance', l.housing], ['Transport allowance', l.transport], ['Other allowance', l.other], ['Overtime', l.overtime], ['Sales commission', l.commission ?? 0]]
  const off: [string, number][] = [[`Unpaid absence (${l.unpaidDays} days)`, l.absenceDeduction], ['Salary advance recovery', l.advanceDeduction]]
  const row = ([k, v]: [string, number]): PaperRow => ({ cells: { what: k, amount: aed(v) } })
  return { kind: 'payslip', title: ['Payslip', 'قسيمة الراتب'], no: r.no, period: month, party: { ...own(['Employee', 'الموظف'], e?.name ?? '', [e?.designation ?? '']), own: false },
    facts: [{ label: 'Employee no.', value: e?.no ?? '' }, { label: 'Bank', value: e?.bank ?? '' }, { label: 'IBAN', value: e?.iban ?? '' }, { label: 'Paid on', value: r.paidOn ? dmy(r.paidOn) : '' }], summary: { label: 'Net pay', ar: 'صافي الراتب', value: `${cur} ${aed(l.net)}` },
    cols: [{ key: 'what', label: 'Description', ar: 'البيان' }, num('amount', `Amount (${cur})`, 'المبلغ')],
    rows: [{ section: 'Earnings', cells: {} }, ...pay.filter(([, v]) => v).map(row), { section: 'Deductions', cells: {} }, ...off.filter(([, v]) => v).map(row)],
    totals: [{ label: 'Gross pay', value: `${cur} ${aed(l.gross)}` }, { label: 'Deductions', value: `−${cur} ${aed(r2(l.absenceDeduction + l.advanceDeduction))}` }, { label: 'Net pay', ar: 'صافي الراتب', value: `${cur} ${aed(l.net)}`, strong: true, id: 'paper-total' }], message: 'Paid by WPS salary transfer.' }
}) }

/** The two warehouse sheets as papers, for a company that prints them on a template of its own (Settings, Print Templates). Quantities only. */
export const transferPaper = (d: Data, t: Transfer, from: string, to: string): Paper => ({ kind: 'transfer-note', office: true, title: ['Stock Transfer Dispatch Note', 'إذن صرف تحويل مخزون'], no: t.no, seller: seller(d), party: own(['Deliver to', 'التسليم إلى'], to),
  facts: [{ label: 'From', ar: 'من', value: from }, { label: 'Dispatched', ar: 'تاريخ الصرف', value: dmy(t.dispatch?.date ?? t.date) }, { label: 'Vehicle', ar: 'المركبة', value: t.vehicle ?? '' }, { label: 'Driver', ar: 'السائق', value: t.driver ?? '' }, { label: 'Reason', ar: 'السبب', value: t.reason ?? '' }],
  cols: [NO, ITEM, num('qty', 'Qty sent', 'الكمية المرسلة'), { key: 'got', label: 'Qty received / remarks', ar: 'المستلم / ملاحظات' }], details: ITEM_DETAILS, rows: t.lines.filter(l => l.qty > 0).map((l, i) => itemRow(d, i, l)), totals: [], signatures: [{ label: 'Dispatched by (name, signature)', ar: 'صرفه' }, SIGN.got] })
export const pickListPaper = (d: Data, p: { no: string; date: string; wh: string; orders: string[]; lines: { sku: string; name: string; bin: string; batch: string; qty: string; orders: string }[] }): Paper => ({ kind: 'pick-list', office: true, title: ['Pick List', 'قائمة الالتقاط'], no: p.no, seller: seller(d), party: own(['Warehouse', 'المستودع'], p.wh),
  facts: [fact('Date', dmy(p.date)), { label: 'Orders', ar: 'الطلبات', value: p.orders.join(', ') }], cols: [{ key: 'bin', label: 'Shelf', ar: 'الرف' }, ITEM, { key: 'batch', label: 'Batch', ar: 'الدفعة', optional: true }, num('qty', 'To pick', 'المطلوب'), { key: 'picked', label: 'Picked', ar: 'الملتقط' }, { key: 'orders', label: 'For orders', ar: 'للطلبات', optional: true }], details: ITEM_DETAILS,
  rows: p.lines.map(l => ({ line: l.sku, ...itemPic(itemOf(d, l.sku)), cells: { bin: l.bin, item: l.name, batch: l.batch, qty: l.qty, picked: '', orders: l.orders }, notes: itemNotes(itemOf(d, l.sku), l.sku) })), totals: [], signatures: [{ label: 'Picked by', ar: 'التقطه' }, { label: 'Checked by', ar: 'راجعه' }] })
