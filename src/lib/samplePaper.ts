/* A sample of every document type for Settings, Print Templates: made by the same functions as the real documents, on made-up
   customers, items and amounts, with the company's own name, logo, TRN, bank details and terms. Nothing here is saved. */
import type { Paper } from './customerPaper'
import { addDays, today } from './util'
import { docPaper, fact, letterView, packageSlipView, paperParty, paperSeller, receiptPaper, type DocKind } from './printDoc'
import { advanceView, billView, chequeView, debitNoteView, goodsReceiptView, journalView, materialRequestView, payslipView, paymentVoucherView, pickListPaper, rfqView, stockEntryView, transferPaper } from './officePaper'
import { purchaseOrderPaper } from './purchasePrint'
import { currencyView, ledgerView, outstandingView } from './statementPaper'
import type { PaperView } from './paperView'
import type { Bill, Data, Employee, GoodsReceiptDoc, Item, ManualJournal, Party, Payment, PayrollLine, PayrollRun, PDC, PurchaseOrder, PurchaseReturn, StockEntry, Transfer } from './types'

const AGEING = [30, 60, 90]
/** Two drawn products, so the sample shows where the items' pictures go. */
const drawn = (body: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">${body}</svg>`)}`
const CABLE = drawn('<g fill="none" stroke="#2b3736"><circle cx="80" cy="80" r="52" stroke-width="16"/><circle cx="80" cy="80" r="30" stroke-width="10" stroke="#5b6967"/><path d="M128 100q14 30 24 34" stroke-width="12"/></g>')
const BREAKER = drawn('<rect x="50" y="16" width="60" height="128" rx="5" fill="#e6ebea" stroke="#7a8685" stroke-width="3"/><rect x="62" y="56" width="36" height="48" rx="3" fill="#fff" stroke="#7a8685" stroke-width="2"/><rect x="70" y="62" width="20" height="22" rx="2" fill="#2b3736"/><circle cx="80" cy="34" r="7" fill="#7a8685"/><circle cx="80" cy="126" r="7" fill="#7a8685"/>')
/** The company with sample records in place of its own, so no real customer or price is on the screen. */
function sampleData(d: Data) {
  const t = today(), ago = (n: number) => addDays(t, -n)
  const item = (sku: string, name: string, uom: string, price: number, more: Partial<Item> = {}) => ({ sku, name, uom, price, cost: Math.round(price * 70) / 100, barcode: '', category: '', group: '', reorderLevel: 0, ...more }) as unknown as Item
  const items = [
    item('CBL-0416', 'Armoured Cable 4C x 16 mm² XLPE', 'MTR', 38.5, { brand: 'Ducab', partNumber: 'XLPE-4C16', description: 'Copper conductor, 0.6/1 kV, black sheath', hsCode: '85446000', origin: 'AE', pictureId: CABLE }),
    item('BRK-0032', 'MCB 32A Single Pole, C Curve', 'PCS', 24, { brand: 'Schneider', partNumber: 'EZ9F56132', hsCode: '85362000', origin: 'FR', pictureId: BREAKER }),
    item('SVC-INST', 'Installation and testing', 'HRS', 95, { description: 'Two electricians, at your site' }),
  ]
  const person = (id: string, code: string, name: string, contact: string, city: string) => ({ id, code, name, contactTitle: 'Mr', contact, phone: '501234567', phoneCode: '971', email: `accounts@${id}.example`, address: 'Office 1204, Al Reem Tower, Sheikh Zayed Road', city, state: city, poBox: '12345', country: 'AE', trn: '100123456700003', creditDays: 30 }) as unknown as Party
  const customer = person('customer', 'CUST-0001', 'Sample Customer Contracting LLC', 'Rashid Al Amiri', 'Dubai'), supplier = person('supplier', 'SUPP-0001', 'Sample Supplier Trading LLC', 'Sameer Khan', 'Sharjah')
  const wh = d.warehouses[0], bank = d.accounts.find(a => /bank/i.test(a.name)) ?? d.accounts[0], bankCode = bank?.code ?? ''
  const lines = [{ sku: 'CBL-0416', qty: 120, cost: 26.95, received: 0 }, { sku: 'BRK-0032', qty: 48, cost: 16.8, received: 0 }]
  const net = 4040.4, vat = 202.02, total = 4242.42
  const po = { id: 'po', no: 'PO-0001', date: ago(12), expected: addDays(t, 6), supplierId: supplier.id, wh: wh?.id ?? '', status: 'Approved', lines, receipts: [], note: '', supplierRef: 'SQ-7781', notes: 'Deliver between 8 am and 2 pm.' } as unknown as PurchaseOrder
  const bill = { id: 'bill', no: 'BILL-0001', supplierRef: 'INV-55871', date: ago(5), dueDate: addDays(t, 25), supplierId: supplier.id, branchId: d.branches[0]?.id ?? '', poId: po.id, receiptIds: [], memo: '', net, vat, total, paid: 0 } as unknown as Bill
  const invoice = { id: 'inv', no: 'INV-0001', date: ago(20), dueDate: addDays(t, 10), customerId: customer.id, total: 6652.8, net: 6336, vat: 316.8, paid: 0 }
  const pay = { id: 'rcp', no: 'RCP-0001', date: t, kind: 'in', partyId: customer.id, bankAccount: bankCode, amount: 7000, ref: 'TRF 884512', allocations: [{ docId: invoice.id, amount: 6652.8 }] } as unknown as Payment
  const paid = { ...pay, id: 'pay', no: 'PAY-0001', kind: 'out', partyId: supplier.id, amount: total, allocations: [{ docId: bill.id, amount: total }] } as unknown as Payment
  const staff = { id: 'emp', no: 'EMP-0001', name: 'Sample Employee', designation: 'Sales Executive', bank: 'Emirates NBD', iban: 'AE07 0331 2345 6789 0123 456' } as unknown as Employee
  const x = { ...d, items: [...items], customers: [customer], suppliers: [supplier], inactiveItems: [], inactiveCustomers: [], inactiveSuppliers: [], pos: [po], bills: [bill], invoices: [invoice], payments: [pay, paid], employees: [staff], salesOrders: [{ id: 'so', no: 'SO-0001', lines: [] }] } as unknown as Data
  return { x, t, ago, customer, supplier, wh, bankCode, po, bill, pay, paid, staff, net, vat, total }
}

export function samplePaper(d: Data, kind: string, ageing = AGEING): Paper {
  const s = sampleData(d), { x, t, ago, customer, supplier, wh } = s, whName = wh?.name ?? 'Main Warehouse', cur = d.company.currency || 'AED'
  const at = (v: PaperView) => v.make(x, { ageing } as Parameters<PaperView['make']>[1])
  const goods = [{ sku: 'CBL-0416', qty: 120, price: 38.5, lineNet: 4620, lineVat: 231 }, { sku: 'BRK-0032', qty: 48, price: 24, lineNet: 1152, lineVat: 57.6 }], sold = [...goods, { sku: 'SVC-INST', qty: 6, price: 94, lineNet: 564, lineVat: 28.2 }], counted = goods.map(({ sku, qty }) => ({ sku, qty }))
  const day = (n: string) => n.split('-').reverse().join('/')
  const doc = (k: DocKind, no: string, meta: [string, string][], lines: Parameters<typeof docPaper>[1]['lines'] = sold, note?: string) => docPaper(x, { kind: k, no, date: t, customerId: customer.id, meta, lines, note })
  const party = { id: customer.id, name: customer.name, contact: customer.contact, email: '', phone: '', creditDays: 30 }, aging = { current: '0', d30: '0', d60: '0', d90: '0', over: '0' }
  const st = { party, from: ago(60), to: t, opening: '1250.00', closing: '5402.80', debits: '6652.80', credits: '2500.00', pdcHeld: '0', aging,
    lines: [{ date: ago(40), doc: 'RCP-0001', ref: 'TRF 884512', sourceType: 'customer_receipt', memo: 'Payment received', debit: '0', credit: '2500.00', balance: '-1250.00' }, { date: ago(20), doc: 'INV-0001', ref: 'LPO-4471', sourceType: 'sales_invoice', memo: 'Tax invoice', debit: '6652.80', credit: '0', balance: '5402.80' }] }
  const os = { party, asOf: t, docs: [{ id: 'a', docNo: 'INV-0001', date: ago(20), due: addDays(t, 10), total: '6652.80', balance: '4152.80', days: 0 }, { id: 'b', docNo: 'INV-0000', date: ago(75), due: ago(45), total: '1250.00', balance: '1250.00', days: 45 }], open: '5402.80', overdue: '1250.00', aging, ledger: '5402.80', onAccount: '0' }
  const cheque = (direction: 'in' | 'out') => at(chequeView({ id: 'c', no: direction === 'in' ? 'PDC-0001' : 'CHQ-0001', direction, partyId: direction === 'in' ? customer.id : supplier.id, chequeNo: '000451', bankName: 'Emirates NBD', chequeDate: addDays(t, 30), receivedOn: t, amount: direction === 'in' ? 6652.8 : s.total, bankAccount: s.bankCode, status: direction === 'in' ? 'Received' : 'Issued', allocations: [{ docId: direction === 'in' ? 'inv' : 'bill', amount: direction === 'in' ? 6652.8 : s.total }], history: [] } as unknown as PDC))
  const make: Record<string, () => Paper> = {
    enquiry: () => doc('enquiry', 'ENQ-0001', [['Reference', 'Site 14 cabling']]),
    quotation: () => doc('quotation', 'QUO-0001', [['Valid until', day(addDays(t, 30))], ['Payment terms', '30 days'], ['Salesman', 'Sample Salesman'], ['Reference', 'Site 14 cabling']], sold, 'Prices are valid for 30 days. Delivery within one week of your order.'),
    'sales-order': () => doc('sales-order', 'SO-0001', [['Customer LPO no.', 'LPO-4471'], ['Payment terms', '30 days'], ['Salesman', 'Sample Salesman']]),
    proforma: () => doc('proforma', 'PRO-0001', [['Valid until', day(addDays(t, 30))], ['Sales order', 'SO-0001']]),
    'delivery-note': () => doc('delivery-note', 'DN-0001', [['Customer LPO no.', 'LPO-4471'], ['Sales order', 'SO-0001']], goods, 'Please check the goods and sign for what you received.'),
    'tax-invoice': () => doc('tax-invoice', 'INV-0001', [['Due date', day(addDays(t, 30))], ['Payment terms', '30 days'], ['Customer LPO no.', 'LPO-4471'], ['Sales order', 'SO-0001'], ['Delivery note', 'DN-0001'], ['Salesman', 'Sample Salesman']], sold, 'Please quote the invoice number with your payment.'),
    'credit-note': () => doc('credit-note', 'CN-0001', [['Original invoice', 'INV-0001'], ['Reason', 'Goods returned']], [{ sku: 'BRK-0032', qty: 8, price: 24, lineNet: 192, lineVat: 9.6 }]),
    'package-slip': () => at(packageSlipView({ no: 'PKG-0001', date: t, soId: 'so', customerId: customer.id, lines: counted, boxes: 3, weightKg: 86, dims: '60 x 40 x 40 cm', notes: '', shipment: { no: 'SHP-0001', carrier: 'Own vehicle', tracking: '', driver: 'Sample Driver', expected: addDays(t, 1) } })),
    proposal: () => ({ kind: 'proposal', title: ['Commercial Proposal', 'عرض تجاري'], no: 'EST-0001 rev 1', seller: paperSeller(x), party: paperParty(customer, 'Customer'),
      facts: [fact('Date', day(t)), { label: 'Valid for', value: '30 days' }, { label: 'Project', value: 'Warehouse lighting' }, { label: 'Site', value: 'Dubai Industrial City' }, { label: 'Material supply', value: 'Turnkey, by us' }], summary: { label: 'Total before VAT', value: `${cur} 18,450.00` },
      cols: [{ key: 'item', label: 'Item' }, { key: 'unit', label: 'Unit', optional: true }, { key: 'qty', label: 'Qty', num: true }, { key: 'rate', label: 'Rate', num: true }, { key: 'amount', label: `Amount (${cur})`, num: true }],
      rows: [{ section: 'Lighting', cells: {} as Record<string, string> }, { cells: { item: 'LED high bay 150 W, supply and fix', unit: 'no.', qty: '30', rate: '415.00', amount: '12,450.00' } }, { section: 'Wiring', cells: {} as Record<string, string> }, { cells: { item: 'Conduit and cable per point', unit: 'no.', qty: '30', rate: '200.00', amount: '6,000.00' } }],
      totals: [{ label: 'Total before VAT', value: `${cur} 18,450.00`, strong: true }], message: 'Prices exclude VAT.', signatures: [{ label: 'Prepared by' }, { label: 'Authorised signatory', image: true }, { label: 'Accepted by the client' }] }),
    'material-request': () => at(materialRequestView({ no: 'MR-0001', date: t, neededBy: addDays(t, 7), whName, purpose: 'Stock for site 14', by: 'Sample Storekeeper', status: 'Approved', lines: counted })),
    rfq: () => at(rfqView({ no: 'RFQ-0001', date: t, dueDate: addDays(t, 5), wh: wh?.id ?? '', whName, lines: counted })),
    'purchase-order': () => purchaseOrderPaper(x, s.po),
    'goods-receipt': () => at(goodsReceiptView({ id: 'g', no: 'GRN-0001', date: t, poId: 'po', supplierId: supplier.id, wh: wh?.id ?? '', branchId: '', deliveryNote: 'DN-88120', lines: counted.map((l, i) => ({ lineNo: i + 1, poLineNo: i + 1, ...l, description: '', cost: 0, value: 0, toBill: 0, billed: 0 })) } as unknown as GoodsReceiptDoc)),
    bill: () => at(billView(s.bill, [{ key: '1', sku: 'CBL-0416', label: '', qty: 120, price: 26.95, net: 3234, vat: 161.7 }, { key: '2', sku: 'BRK-0032', label: '', qty: 48, price: 16.8, net: 806.4, vat: 40.32 }])),
    'debit-note': () => at(debitNoteView({ id: 'r', no: 'PRN-0001', debitNoteNo: 'DBN-0001', date: t, poId: 'po', supplierId: supplier.id, wh: '', reason: 'Damaged on arrival', by: '', lines: [{ sku: 'BRK-0032', qty: 6, cost: 16.8 }], net: 100.8, vat: 5.04, total: 105.84, billId: 'bill', applied: 0, mode: 'debit-note' } as PurchaseReturn)),
    receipt: () => receiptPaper(x, 'rcp'), 'payment-voucher': () => at(paymentVoucherView(s.paid)),
    'advance-receipt': () => at(advanceView('customer', { no: 'ADV-0001', date: t, partyId: customer.id, amount: 5000, left: 5000, bankAccount: s.bankCode, order: 'SO-0001', ref: 'TRF 884513', uses: [] })),
    'advance-payment': () => at(advanceView('supplier', { no: 'ADP-0001', date: t, partyId: supplier.id, amount: 2000, left: 2000, bankAccount: s.bankCode, order: 'PO-0001', ref: 'TRF 884514', uses: [] })),
    'cheque-received': () => cheque('in'), 'cheque-issued': () => cheque('out'),
    journal: () => at(journalView({ id: 'j', no: 'JV-0001', date: t, memo: 'Office rent for the month', lines: [{ account: x.accounts[1]?.code ?? '', debit: 8000, credit: 0 }, { account: s.bankCode, debit: 0, credit: 8000 }] } as ManualJournal)),
    statement: () => at(ledgerView(x, 'customer', st, os)), outstanding: () => at(outstandingView(x, 'customer', os)),
    'statement-currency': () => at(currencyView(x, 'customer', st, os, { party: { id: customer.id, name: customer.name, currency: 'USD', creditDays: 30 }, base: cur, from: st.from, to: st.to, currency: null, opening: '0', closing: '5402.80', consolidatedBase: '5402.80', reconciliation: { openDocuments: '0', ledger: '0', onAccount: '0' }, exchange: { realised: '0' },
      entries: [{ date: ago(20), docNo: 'INV-0001', journal: '', sourceType: 'sales_invoice', memo: '', currency: 'USD', foreignAmount: '1811.52', rate: '3.6725', docRate: null, baseAmount: '6652.80', debit: '6652.80', credit: '0', exchangeDifference: null, exchangeAdjustment: false, dueDate: addDays(t, 10), overdueDays: 0, balance: '6652.80' }], outstandingByCurrency: [{ currency: 'USD', amount: '1811.52', overdue: '0', baseEquivalent: '6652.80', documents: 1 }] }, '')),
    reminder: () => at(letterView({ kind: 'reminder', title: ['Payment Reminder', 'تذكير بالدفع'], no: 'First reminder', date: t, customerId: customer.id, subject: 'Invoices due for payment', body: `Dear Rashid Al Amiri,\n\nOur records show ${cur} 1,250.00 past its due date. Please arrange the payment this week.\n\nThank you.`, file: 'Reminder', amount: `${cur} 1,250.00` })),
    'transfer-note': () => transferPaper(x, { id: 't', no: 'TRF-0001', date: t, fromWh: '', toWh: '', status: 'In transit', lines: counted.map(l => ({ ...l, received: 0 })), receipts: [], note: '', vehicle: 'Dubai A 12345', driver: 'Sample Driver', reason: 'Stock for the branch' } as unknown as Transfer, whName, d.warehouses[1]?.name ?? 'Branch store'),
    'pick-list': () => pickListPaper(x, { no: 'PICK-0001', date: t, wh: whName, orders: ['SO-0001'], lines: [{ sku: 'CBL-0416', name: 'Armoured Cable 4C x 16 mm² XLPE', bin: 'A-02-1', batch: 'B-2214', qty: '120 MTR', orders: 'SO-0001' }, { sku: 'BRK-0032', name: 'MCB 32A Single Pole, C Curve', bin: 'B-01-3', batch: '', qty: '48 PCS', orders: 'SO-0001' }] }),
    'stock-entry': () => at(stockEntryView({ id: 'e', no: 'STE-0001', date: t, purpose: 'Material Issue', wh: wh?.id ?? '', account: '', reason: 'Used at site 14', by: d.users[0]?.id ?? '', lines: counted } as StockEntry)),
    payslip: () => at(payslipView({ id: 'pr', no: 'PAYRUN-0001', month: t.slice(0, 7), created: t, status: 'Paid', lines: [], paidOn: t } as unknown as PayrollRun, { empId: 'emp', basic: 5000, housing: 2000, transport: 800, other: 0, overtime: 250, unpaidDays: 1, absenceDeduction: 166.67, advanceDeduction: 0, gross: 8050, net: 7883.33, gratuityAccrual: 0 } as PayrollLine, 'This month')),
  }
  return (make[kind] ?? make['tax-invoice'])()
}
