/* Phase 5, step 1 (23 Dec): a supplier's bill read from its PDF or photo into the New bill form. The server reads and matches
   it (server/src/readBill.ts); here are its answer, the points still to check, and the words for them. */
import { api } from './server'
import { tf, t } from './i18n'

export interface BillFlag { key: string; field: 'supplier' | 'ref' | 'date' | 'po' | 'lines' | 'bill'; code: string; p: Record<string, string> }
export interface OrderMatch { poId: string; docNo: string; lines: { lineNo: number; sku: string; qty: string; price: string | null }[]; extra: { sku: string; qty: string; price: string }[]; billDiscount: string; flags: BillFlag[] }
export interface BillFill {
  mode: 'po' | 'items' | 'expense'; supplierId: string; newSupplier: { name: string; trn: string } | null
  ref: string; date: string; currency: string; net: string; total: string; memo: string; poId: string
  orders: OrderMatch[]; items: { sku: string; qty: string; price: string }[]; flags: BillFlag[]
  duplicate: { billId: string; docNo: string } | null
}
export type BillAnswer = { isBill: false; what: string } | { isBill: true; fill: BillFill }
export const readBillOnServer = (fileName: string, content: string) => api<BillAnswer>('POST', '/ai/read-bill', { fileName, content })

/** What the form keeps of the reading, on the draft too: what was read, and the points ticked. */
export interface BillReading { file: string; fill: BillFill; ticked: string[]; /** made from this received e-invoice, not from a file */ einv?: string }
/** The same fields and points from a supplier's e-invoice (25 Dec), with the PDF the supplier put in it, if any. */
export const fillFromEInvoice = (id: string) => api<{ name: string; fill: BillFill; pdf: { name: string; content: string } | null }>('POST', `/einvoicing/received/${encodeURIComponent(id)}/fill`, {})
export const pdfFile = (p: { name: string; content: string }) => new File([Uint8Array.from(atob(p.content), c => c.charCodeAt(0))], p.name, { type: 'application/pdf' })
/** The form's own values, by what a point is about: a value changed from what was read is a point corrected. */
export interface BillNow { supplier: string; ref: string; date: string; po: string }

const readOf = (f: BillFill, field: BillFlag['field']) => field === 'supplier' ? f.supplierId : field === 'ref' ? f.ref : field === 'date' ? f.date : field === 'po' ? f.poId : null
/** The points of this reading, each open until the user ticks it or changes the value it is about. */
export function billPoints(r: BillReading, now: BillNow, onOrder: boolean): { flag: BillFlag; done: boolean; fixed: boolean }[] {
  const order = onOrder ? r.fill.orders.find(o => o.poId === now.po) : undefined
  return [...r.fill.flags, ...(order?.flags ?? [])].map(flag => {
    const was = readOf(r.fill, flag.field), is = flag.field === 'lines' || flag.field === 'bill' ? '' : now[flag.field]
    const fixed = was !== null && !!is && is !== was
    return { flag, fixed, done: fixed || r.ticked.includes(flag.key) }
  })
}
/** Points a tick alone cannot settle: the form needs a value there first. */
export const needsValue = (flag: BillFlag, now: BillNow, onOrder: boolean) => flag.field === 'supplier' ? !now.supplier : flag.field === 'ref' ? !now.ref.trim() : flag.field === 'date' ? !now.date : flag.field === 'po' ? onOrder && !now.po : false

export const WORDS: Record<string, string> = {
  supplier_new: '{name} is not one of your suppliers. Add it, or choose the supplier.',
  supplier_many: 'More than one supplier matches {name}. Choose the right one.',
  supplier_trn: 'The TRN on the bill is {trn}; {name} has {ours}. Check it is the same supplier.',
  bank: 'The bank account printed on the bill is not the one saved for {name}. Confirm it with the supplier before paying. The saved one is not changed.',
  other_company: 'This bill is addressed to {name}, not to your company.',
  no_ref: 'No invoice number was found. Type it from the bill.',
  no_date: 'The bill date could not be read. Today is shown: correct it from the bill.',
  ref_alike: 'Bill {no} has nearly the same invoice number: {ref}. Check this is not the same bill.',
  ref_draft: 'Draft {no} already has this invoice number.',
  bill_twin: 'Bill {no} from this supplier has the same date and total. Check this is not the same bill.',
  total_sum: 'The totals printed do not add up: {net} and VAT {vat} are not {total}.',
  lines_sum: 'The lines come to {lines}, but the bill says {net} before VAT.',
  line_sum: '{line}: {qty} at {price} is not {amount}. The price here is worked out from {amount}.',
  line_unread: '{line}: the quantity or price could not be read. Add this line by hand.',
  line_left: '{line} ({amount}) is not in your items, so it is not on this form. Add it by hand, or enter it on another bill.',
  line_guess: '{line} was matched to {sku}. Check it is the same item.',
  incl_vat: 'The prices on the bill include VAT. They are shown here before VAT.',
  discount_spread: 'The discount of {discount} is taken off each price here.',
  qty_over: '{sku}: the bill says {bill}, but only {left} can be billed on this order. {left} is filled in.',
  price_over: '{sku}: the bill price {bill} is above the order price {order}.',
  po_nothing: 'Order {no} has nothing received and waiting for a bill. Receive the goods first, or check the order.',
  po_unknown: 'The bill names order {no}, which was not found for this supplier. Choose the order.',
  po_guess: 'The bill has no order number. {no} was chosen because its items match.',
  po_choose: 'The bill has no order number. Choose one of these orders: {nos}.',
  currency_po: 'The bill is in {bill} and order {no} is in {order}.',
  currency_items: 'The bill is in {bill}. This form takes prices in {base}: change them before you save.',
  no_net: 'No amount was found. Type it from the bill.',
  where_expense: 'The bill does not say which expense account and branch to use. Check both.',
  where_items: 'The bill does not say which warehouse the goods are for. Check Goods arrive in.',
  no_vat: 'The bill shows no VAT, but VAT is added to an expense bill. If the supplier is not registered for VAT, say so on the supplier first.',
  unclear_supplier: 'The supplier\'s name is hard to read. Check it.',
  unclear_invoice_number: 'The invoice number is hard to read. Check it.',
  unclear_invoice_date: 'The bill date is hard to read. Check it.',
  unclear_currency: 'The currency is hard to read. Check it.',
  unclear_purchase_order: 'The order number is hard to read. Check the order.',
  unclear_lines: 'Some lines are hard to read. Check each quantity and price.',
  unclear_discount: 'The discount is hard to read. Check it.',
  unclear_vat: 'The VAT is hard to read. Check it.',
  unclear_total: 'The total is hard to read. Check it.',
  test_einvoice: 'This e-invoice came through a test connection. Do not submit the bill unless it is a real one.',
  form_total: 'This form comes to {form}, but the bill says {bill}: a difference of {diff}.',
}
export const flagWords = (f: BillFlag) => tf(t(WORDS[f.code] ?? f.code), f.p)

const MAX = 5 * 1024 * 1024
/** A phone photo is often larger than a file may be: it is made smaller, still sharp enough to read and to keep. */
export async function fitFile(f: File): Promise<File> {
  if (!f.type.startsWith('image/') || f.size <= 3 * 1024 * 1024) { if (f.size > MAX) throw new Error(t('The file is larger than 5 MB.')); return f }
  const img = await createImageBitmap(f), k = Math.min(1, 2500 / Math.max(img.width, img.height))
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const b = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.88))
  if (!b || b.size > MAX) throw new Error(t('The file is larger than 5 MB.'))
  return new File([b], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
}

/** The file a draft was read from, from the draft's own attachments, so it can be looked at again while checking. */
export async function draftBillFile(draftId: string, name: string): Promise<File | null> {
  const r = await api<{ attachments?: { id: string; fileName: string }[] } | { id: string; fileName: string }[]>('GET', `/attachments?docType=posting_draft&docId=${encodeURIComponent(draftId)}`)
  const a = (Array.isArray(r) ? r : r.attachments ?? []).find(x => x.fileName === name)
  if (!a) return null
  const x = await fetch(`/api/attachments/${encodeURIComponent(a.id)}/file`, { credentials: 'same-origin' })
  return x.ok ? new File([await x.blob()], name, { type: x.headers.get('content-type') ?? '' }) : null
}
