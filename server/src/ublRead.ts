import type { BillRead } from './readBill.js'

/* A supplier's e-invoice read (25 Dec): the UBL XML a provider hands over, made by any accounting system, into the same fields
   the bill reader fills. The file comes from outside, so it is read by a small reader of its own that knows elements, attributes
   and text only: a DOCTYPE (and with it any entity) is refused, and size and depth are limited. Namespace prefixes are the
   sender's choice, so names are compared without them. */

export class XmlError extends Error {}
export interface Node { name: string; attrs: Record<string, string>; text: string; kids: Node[] }
const MAX = 10 * 1024 * 1024, DEEP = 40, MANY = 200_000

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (s: string) => s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|\w{1,8});/g, (m, e: string) => {
  if (e[0] !== '#') return ENT[e] ?? m
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
})
const local = (s: string) => s.slice(s.indexOf(':') + 1)

export function parseXml(src: string): Node {
  if (src.length > MAX) throw new XmlError('it is larger than 10 MB')
  const root: Node = { name: '', attrs: {}, text: '', kids: [] }, stack = [root]
  let i = 0, count = 0
  while (i < src.length) {
    const lt = src.indexOf('<', i), top = stack[stack.length - 1]!
    const said = src.slice(i, lt < 0 ? src.length : lt)
    if (said.trim()) { if (stack.length === 1) { if (said.replace(/^\uFEFF/, '').trim()) throw new XmlError('it is not XML') } else top.text += plain(said) }
    if (lt < 0) break
    const jump = (open: string, close: string) => {
      if (!src.startsWith(open, lt)) return false
      const end = src.indexOf(close, lt + open.length)
      if (end < 0) throw new XmlError('it is cut off')
      if (open === '<![CDATA[') top.text += src.slice(lt + open.length, end)
      i = end + close.length
      return true
    }
    if (jump('<!--', '-->') || jump('<![CDATA[', ']]>') || jump('<?', '?>')) continue
    if (src[lt + 1] === '!') throw new XmlError('it holds a document type, which an e-invoice never does')
    // the end of the tag: a > inside a quoted attribute is part of it
    let gt = lt + 1, quote = ''
    for (; gt < src.length; gt++) { const ch = src[gt]!; if (quote) { if (ch === quote) quote = '' } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') break }
    if (gt >= src.length) throw new XmlError('it is cut off')
    const tag = src.slice(lt + 1, gt)
    i = gt + 1
    if (tag[0] === '/') {
      const n = local(tag.slice(1).trim())
      if (stack.length < 2 || stack.pop()!.name !== n) throw new XmlError(`</${n.slice(0, 40)}> does not match what is open`)
      continue
    }
    const self = tag.endsWith('/'), inside = self ? tag.slice(0, -1) : tag, name = /^[A-Za-z_][\w:.-]*/.exec(inside)?.[0]
    if (!name) throw new XmlError('it is not well formed')
    if (++count > MANY || stack.length > DEEP) throw new XmlError('it is too large')
    const node: Node = { name: local(name), attrs: {}, text: '', kids: [] }
    for (const m of inside.slice(name.length).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[local(m[1]!)] = plain(m[2] ?? m[3] ?? '')
    top.kids.push(node)
    if (!self) stack.push(node)
  }
  if (stack.length !== 1) throw new XmlError(`<${stack[stack.length - 1]!.name}> is never closed`)
  if (root.kids.length !== 1) throw new XmlError('it is not one document')
  return root.kids[0]!
}

const kid = (n: Node | undefined, ...names: string[]): Node | undefined => names.reduce<Node | undefined>((x, k) => x?.kids.find(c => c.name === k), n)
const kids = (n: Node | undefined, name: string) => n?.kids.filter(c => c.name === name) ?? []
const say = (n: Node | undefined, ...names: string[]) => (kid(n, ...names)?.text ?? '').replace(/\s+/g, ' ').trim()
const num = (s: string) => /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s

export interface EInvRead {
  kind: 'invoice' | 'credit-note'; uuid: string; no: string; date: string; dueDate: string; currency: string
  supplier: { name: string; trn: string; endpoint: string; iban: string }
  buyer: { name: string; trn: string; endpoint: string }
  orderRef: string; billingRef: string
  net: string; vat: string; total: string; discount: string
  lines: { code: string; description: string; qty: string; unit: string; price: string; amount: string; vatPercent: string }[]
  /** a PDF of the invoice the supplier put inside the e-invoice, in base64 */
  pdf: { name: string; content: string } | null
}

export function readEInvoice(xml: string): EInvRead {
  let doc = parseXml(xml)
  // some providers hand over the Peppol envelope with the document in it
  if (doc.name === 'StandardBusinessDocument') doc = doc.kids.find(k => k.name === 'Invoice' || k.name === 'CreditNote') ?? doc
  if (doc.name !== 'Invoice' && doc.name !== 'CreditNote') throw new XmlError(`it is a "${doc.name.slice(0, 40)}", not an invoice or a credit note`)
  const cn = doc.name === 'CreditNote' || say(doc, 'InvoiceTypeCode') === '381'
  const party = (n: Node | undefined) => {
    const p = kid(n, 'Party'), e = kid(p, 'EndpointID')
    // the TRN: from the VAT registration, else any 15 digits the party states
    const trn = [...kids(p, 'PartyTaxScheme').map(x => say(x, 'CompanyID')), say(p, 'PartyLegalEntity', 'CompanyID')].map(x => x.replace(/\D/g, '')).find(x => x.length === 15) ?? ''
    return { name: (say(p, 'PartyLegalEntity', 'RegistrationName') || say(p, 'PartyName', 'Name')).slice(0, 200), trn, endpoint: e ? `${e.attrs.schemeID ?? ''}:${e.text.trim()}`.slice(0, 80) : '' }
  }
  const totals = kid(doc, 'LegalMonetaryTotal'), currency = say(doc, 'DocumentCurrencyCode').toUpperCase()
  // the VAT total in the document's currency, not the second one in AED
  const vatNodes = kids(doc, 'TaxTotal').map(t => kid(t, 'TaxAmount')).filter((x): x is Node => !!x)
  const vat = (vatNodes.find(v => (v.attrs.currencyID ?? currency) === currency) ?? vatNodes[0])?.text.trim() ?? ''
  const lines = kids(doc, doc.name === 'CreditNote' ? 'CreditNoteLine' : 'InvoiceLine').map(l => {
    const item = kid(l, 'Item'), q = kid(l, 'CreditedQuantity') ?? kid(l, 'InvoicedQuantity'), per = num(say(l, 'Price', 'BaseQuantity')) || 1, price = num(say(l, 'Price', 'PriceAmount'))
    return { code: (say(item, 'SellersItemIdentification', 'ID') || say(item, 'StandardItemIdentification', 'ID') || say(item, 'BuyersItemIdentification', 'ID')).slice(0, 300), description: (say(item, 'Name') || say(item, 'Description')).slice(0, 300),
      qty: q?.text.trim() ?? '', unit: q?.attrs.unitCode ?? '', price: price === null ? '' : String(price / per), amount: say(l, 'LineExtensionAmount'), vatPercent: say(item, 'ClassifiedTaxCategory', 'Percent') }
  })
  const file = kids(doc, 'AdditionalDocumentReference').map(r => kid(r, 'Attachment', 'EmbeddedDocumentBinaryObject')).find(b => b?.attrs.mimeCode === 'application/pdf')
  const pdf = file ? file.text.replace(/\s/g, '') : ''
  const iban = kids(doc, 'PaymentMeans').map(m => say(m, 'PayeeFinancialAccount', 'ID').replace(/\s/g, '').toUpperCase()).find(x => /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(x)) ?? ''
  const date = say(doc, 'IssueDate'), due = say(doc, 'DueDate') || kids(doc, 'PaymentMeans').map(m => say(m, 'PaymentDueDate')).find(Boolean) || ''
  return {
    kind: cn ? 'credit-note' : 'invoice', uuid: say(doc, 'UUID').slice(0, 80), no: say(doc, 'ID').slice(0, 60), date: isDate(date) ? date : '', dueDate: isDate(due) ? due : '',
    currency: /^[A-Z]{3}$/.test(currency) ? currency : '', supplier: { ...party(kid(doc, 'AccountingSupplierParty')), iban }, buyer: party(kid(doc, 'AccountingCustomerParty')),
    orderRef: say(doc, 'OrderReference', 'ID').slice(0, 60), billingRef: say(doc, 'BillingReference', 'InvoiceDocumentReference', 'ID').slice(0, 60),
    net: say(totals, 'TaxExclusiveAmount') || say(totals, 'LineExtensionAmount'), vat, total: say(totals, 'PayableAmount') || say(totals, 'TaxInclusiveAmount'), discount: say(totals, 'AllowanceTotalAmount'), lines,
    pdf: pdf.startsWith('JVBERi') && pdf.length < 7_000_000 && /^[A-Za-z0-9+/=]+$/.test(pdf) ? { name: (file!.attrs.filename ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 100) || 'invoice.pdf', content: pdf } : null,
  }
}

/** The same fields the bill reader fills from a PDF, so one matching and one form serve both. Nothing is unclear: it is data, not a picture. */
export const asBillRead = (e: EInvRead): BillRead => ({
  is_supplier_bill: e.kind === 'invoice', what_it_is: e.kind === 'invoice' ? 'e-invoice' : 'credit note',
  supplier_name: e.supplier.name, supplier_trn: e.supplier.trn, supplier_iban: e.supplier.iban, billed_to_name: e.buyer.name, billed_to_trn: e.buyer.trn, invoice_number: e.no, invoice_date: e.date, currency: e.currency,
  purchase_order: e.orderRef, discount: e.discount, net_total: e.net, vat_total: e.vat, grand_total: e.total,
  lines: e.lines.map(l => ({ code: l.code, description: l.description, quantity: l.qty, unit_price: l.price, amount: l.amount })), unclear: [],
})
