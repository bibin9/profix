/* Document reading: turn the text of a supplier tax invoice, a supplier delivery note or an Emirates ID into a
   pre-filled draft for review. In production the scan or photo goes to a vision model (Claude) for the text and
   fields; this offline demo reads the text (from a sample, a pasted copy or a text file) with the same rules the
   review screen applies: match the supplier by TRN then name, the PO by number, items by SKU or name. Nothing is
   posted until a person checks the draft and presses the button. */
import type { Data, Employee } from './types'
import { PostingError, receivePO } from './engine'
import { createBillFromPO, createExpenseBill, unbilledReceipts } from './accounting'
import { audit } from './approvals'
import { round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export type DocKind = 'bill' | 'delivery' | 'eid'
export interface Field<T> { value: T; sure: boolean; from?: string }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** 12/11/2026, 12-11-2026, 2026-11-12, 12 Nov 2026 or 12-NOV-26 → ISO date. Day first, as on UAE documents. */
export function parseDate(s: string): string | null {
  const t = s.trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{2,4})$/)
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }
  m = t.match(/^(\d{1,2})[\s\-/]([A-Za-z]{3,9})[\s\-/,]+(\d{2,4})$/)
  if (m) { const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); if (mo < 0) return null; const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` }
  return null
}
const num = (s: string) => Number(s.replace(/[^0-9.\-]/g, ''))
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !['llc', 'fze', 'fzco', 'co.', 'the', 'and', 'trading', 'company'].includes(w)))
function grab(text: string, re: RegExp) { const m = text.match(re); return m ? m[m.length - 1].trim() : null }
const DATE_RE = '(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/\\-. ]\\d{1,2}[/\\-. ]\\d{2,4}|\\d{1,2}[\\s\\-/][A-Za-z]{3,9}[\\s\\-/,]+\\d{2,4})'

export function classify(text: string): DocKind | null {
  if (/784-?\d{4}-?\d{7}-?\d/.test(text) || /identity card|emirates id/i.test(text)) return 'eid'
  if (/delivery note|delivery order|goods delivered|packing list/i.test(text)) return 'delivery'
  if (/tax invoice|invoice/i.test(text)) return 'bill'
  return null
}

function matchSupplier(d: Data, text: string): Field<string> {
  const trns: string[] = text.match(/\b1\d{14}\b/g) ?? []
  const byTrn = d.suppliers.find(s => s.trn && trns.includes(s.trn))
  if (byTrn) return { value: byTrn.id, sure: true, from: `TRN ${byTrn.trn}` }
  const head = text.split('\n').slice(0, 6).join(' ')
  const best = d.suppliers.map(s => { const w = words(s.name); const h = words(head); const c = [...w].filter(x => h.has(x)).length; return { s, score: c / Math.max(1, w.size) } }).sort((a, b) => b.score - a.score)[0]
  return best && best.score >= 0.5 ? { value: best.s.id, sure: best.score >= 0.75, from: best.s.name } : { value: '', sure: false }
}

/** The purchase order a text names: by its full number (PO-1042, PO-2026-00012, PO-DXB-0007), else what was printed, to say so. */
function orderIn(d: Data, text: string) {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const po = [...d.pos].sort((a, b) => b.no.length - a.no.length).find(p => new RegExp(`(^|[^A-Z0-9-])${esc(p.no)}(?![A-Z0-9-])`, 'i').test(text))
  return { po, poNo: po?.no ?? grab(text, /\b(PO-[A-Z0-9-]*\d)\b/i)?.toUpperCase() }
}

/* ---------------- supplier tax invoice ---------------- */
export interface BillDraft { kind: 'bill'; supplierId: Field<string>; supplierRef: Field<string>; date: Field<string>; net: Field<number>; vat: Field<number>; total: Field<number>; poId: Field<string>; account: Field<string>; memo: string; checks: string[] }
const ACCOUNT_HINTS: [RegExp, string][] = [[/freight|clearing|shipping|container|courier|transport/i, '6200'], [/rent|lease/i, '6100'], [/dewa|sewa|addc|electricity|water/i, '6300'], [/visa|labour|immigration|emirates id/i, '6500'], [/stationery|printer|office|cleaning/i, '6700']]
export function readBill(d: Data, text: string): BillDraft {
  const supplierId = matchSupplier(d, text)
  const ref = grab(text, /(?:invoice|inv)\.?\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,})/i)
  const dt = grab(text, new RegExp(`(?:invoice\\s*date|date)\\s*[:\\-]?\\s*${DATE_RE}`, 'i'))
  const iso = dt ? parseDate(dt) : null
  const AMT = '\\s*(?:\\(?AED\\)?)?\\s*[:\\-]?\\s*(?:AED\\s*)?([\\d,]+\\.\\d{2})'
  const total = [/grand\s*total/, /total\s*(?:amount\s*)?(?:incl\.?|including)\s*vat/, /amount\s*(?:due|payable)/, /(?<!sub\s?-?\s?)(?<!net\s)\btotal(?:\s*amount)?/].map(r => grab(text, new RegExp(r.source + AMT, 'i'))).find(Boolean) ?? null
  const vat = grab(text, /vat\s*(?:@\s*)?(?:5\s*%)?\s*(?:\(?AED\)?)?\s*[:\-]?\s*(?:AED\s*)?([\d,]+\.\d{2})/i)
  const net = grab(text, /(?:sub\s*-?\s*total|net\s*amount|taxable\s*amount|total\s*excl\.?\s*vat)\s*(?:\(?AED\)?)?\s*[:\-]?\s*(?:AED\s*)?([\d,]+\.\d{2})/i)
  let n = net ? num(net) : NaN, v = vat ? num(vat) : NaN, t = total ? num(total) : NaN
  if (Number.isNaN(n) && !Number.isNaN(t)) n = round2(t / 1.05)
  if (Number.isNaN(v) && !Number.isNaN(n)) v = round2(n * 0.05)
  if (Number.isNaN(t) && !Number.isNaN(n)) t = round2(n + v)
  const { po, poNo } = orderIn(d, text)
  const hint = ACCOUNT_HINTS.find(([re]) => re.test(text))
  const checks: string[] = []
  if (!Number.isNaN(n + v + t) && Math.abs(round2(n + v) - t) > 0.02) checks.push(`Net ${n.toFixed(2)} + VAT ${v.toFixed(2)} does not equal the total ${t.toFixed(2)}.`)
  if (!Number.isNaN(n) && !Number.isNaN(v) && Math.abs(v - n * 0.05) > 0.05) checks.push('VAT is not 5% of the net amount.')
  const sup = d.suppliers.find(s => s.id === supplierId.value)
  if (sup && ref && d.bills.some(b => b.supplierId === sup.id && b.supplierRef.toUpperCase() === ref.toUpperCase())) checks.push(`${ref} from ${sup.name} is already booked. This looks like a duplicate.`)
  if (po && po.supplierId !== supplierId.value) checks.push(`${po.no} belongs to another supplier.`)
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  const desc = lines.find(l => /description|being|for:/i.test(l)) ?? lines.find(l => /[a-z]{4,}/i.test(l) && !/invoice|trn|date|total|vat|tel|p\.?o\.? box|email/i.test(l) && !(sup && l.includes(sup.name))) ?? ''
  return {
    kind: 'bill', supplierId, supplierRef: { value: ref ?? '', sure: !!ref }, date: { value: iso ?? today(), sure: !!iso },
    net: { value: Number.isNaN(n) ? 0 : n, sure: !!net }, vat: { value: Number.isNaN(v) ? 0 : v, sure: !!vat }, total: { value: Number.isNaN(t) ? 0 : t, sure: !!total },
    poId: { value: po?.id ?? '', sure: !!po, from: poNo }, account: { value: po ? '' : hint?.[1] ?? '6700', sure: !!hint || !!po },
    memo: desc.replace(/^(description|being|for)\s*[:\-]?\s*/i, '').slice(0, 80), checks,
  }
}
export function postBillDraft(d: Data, b: BillDraft, by: string) {
  if (!b.supplierId.value) fail('Choose the supplier.')
  if (!b.supplierRef.value.trim()) fail('Enter the supplier invoice number.')
  if (b.poId.value) {
    if (!unbilledReceipts(d, b.poId.value).length) fail('Everything received on that PO is already billed. Clear the PO to book it as an expense.')
    const bill = createBillFromPO(d, b.poId.value, { supplierRef: b.supplierRef.value, date: b.date.value, supplierTotal: b.total.value || undefined })
    audit(d, by, bill.id, bill.no, 'Read from document', `${b.supplierRef.value} · checked against ${d.pos.find(p => p.id === b.poId.value)?.no}`)
    return bill
  }
  if (!(b.net.value > 0)) fail('Enter the net amount.')
  const bill = createExpenseBill(d, { supplierId: b.supplierId.value, supplierRef: b.supplierRef.value, account: b.account.value, net: b.net.value, date: b.date.value, memo: b.memo || `Supplier invoice ${b.supplierRef.value}` })
  audit(d, by, bill.id, bill.no, 'Read from document', b.supplierRef.value)
  return bill
}

/* ---------------- supplier delivery note ---------------- */
export interface DeliveryDraft { kind: 'delivery'; supplierId: Field<string>; poId: Field<string>; dnNo: string; date: Field<string>; lines: { sku: string; qty: number; text: string; left: number; sure: boolean }[]; checks: string[] }
export function readDelivery(d: Data, text: string, /** the order picked on the draft, in place of the one the note names */ poId?: string): DeliveryDraft {
  const supplierId = matchSupplier(d, text)
  const named = orderIn(d, text), poNo = named.poNo
  const po = poId ? d.pos.find(p => p.id === poId) : poNo ? named.po : d.pos.filter(p => p.supplierId === supplierId.value && p.status !== 'Received').sort((a, b) => b.date.localeCompare(a.date))[0]
  const dt = grab(text, new RegExp(`date\\s*[:\\-]?\\s*${DATE_RE}`, 'i'))
  const dn = grab(text, /(?:d\.?n\.?|delivery\s*(?:note|order))\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,})/i) ?? ''
  const lines: DeliveryDraft['lines'] = []
  for (const raw of text.split('\n')) {
    const l = raw.trim(); if (!l) continue
    const it = d.items.find(i => new RegExp(`\\b${i.sku.replace(/[-]/g, '\\-')}\\b`, 'i').test(l)) ?? d.items.find(i => !i.hasVariants && l.toLowerCase().includes(i.name.toLowerCase()))
    if (!it || lines.some(x => x.sku === it.sku)) continue
    const nums = (l.replace(it.sku, '').replace(it.name, '').match(/\b\d+(?:\.\d+)?\b/g) ?? []).map(Number).filter(n => Number.isInteger(n) && n > 0)
    const qty = nums.length ? nums[nums.length - 1] : 0
    const pl = po?.lines.find(x => x.sku === it.sku)
    lines.push({ sku: it.sku, qty, text: l, left: pl ? pl.qty - pl.received : 0, sure: !!pl && qty > 0 && qty <= pl.qty - pl.received })
  }
  const checks: string[] = []
  if (!po) checks.push('No open purchase order found. Pick it before receiving.')
  for (const l of lines) {
    if (po && !po.lines.some(x => x.sku === l.sku)) checks.push(`${l.sku} is not on ${po.no}.`)
    else if (po && l.qty > l.left) checks.push(`${l.sku}: ${l.qty} delivered but only ${l.left} left to receive on ${po.no}.`)
  }
  if (po && po.lines.some(x => x.qty > x.received && !lines.some(l => l.sku === x.sku))) checks.push(`Not on the note: ${po.lines.filter(x => x.qty > x.received && !lines.some(l => l.sku === x.sku)).map(x => x.sku).join(', ')}. They stay open on the PO.`)
  return { kind: 'delivery', supplierId, poId: { value: po?.id ?? '', sure: !!po && (!!poNo || !!poId), from: poNo }, dnNo: dn, date: { value: dt ? parseDate(dt) ?? today() : today(), sure: !!dt }, lines, checks }
}
export function postDeliveryDraft(d: Data, x: DeliveryDraft, by: string) {
  const po = d.pos.find(p => p.id === x.poId.value) ?? fail('Choose the purchase order.')
  const lines = x.lines.filter(l => l.qty > 0 && po.lines.some(p => p.sku === l.sku)).map(l => ({ sku: l.sku, qty: Math.min(l.qty, l.left) }))
  receivePO(d, po.id, lines, x.date.value > today() ? today() : x.date.value)
  const r = po.receipts[po.receipts.length - 1]
  audit(d, by, po.id, po.no, 'Received from delivery note', `${x.dnNo || 'note'} → ${r.no} · ${lines.map(l => `${l.qty} × ${l.sku}`).join(', ')}`)
  return r
}

/* ---------------- Emirates ID ---------------- */
export interface EidDraft { kind: 'eid'; name: Field<string>; idNo: Field<string>; nationality: Field<string>; dob: Field<string>; expiry: Field<string>; sex: Field<string>; checks: string[] }
/** Emirates ID numbers are 784-YYYY-NNNNNNN-C, where YYYY is the birth year and C a Luhn check digit. */
export function eidValid(id: string) {
  const digits = id.replace(/\D/g, '')
  if (!/^784\d{12}$/.test(digits)) return false
  let sum = 0
  for (let i = 0; i < 15; i++) { let n = Number(digits[14 - i]); if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9 } sum += n }
  return sum % 10 === 0
}
export function readEid(d: Data, text: string): EidDraft {
  const id = grab(text, /(784-?\d{4}-?\d{7}-?\d)/)
  const name = grab(text, /name\s*[:\-]?\s*([A-Za-z][A-Za-z .'-]{2,60})/i)
  const nat = grab(text, /nationality\s*[:\-]?\s*([A-Za-z ]{3,30})/i)
  const dob = grab(text, new RegExp(`(?:date\\s*of\\s*birth|birth\\s*date|dob)\\s*[:\\-]?\\s*${DATE_RE}`, 'i'))
  const exp = grab(text, new RegExp(`(?:expiry\\s*date|expiry|date\\s*of\\s*expiry|valid\\s*until)\\s*[:\\-]?\\s*${DATE_RE}`, 'i'))
  const sex = grab(text, /sex\s*[:\-]?\s*([MF])\b/i)
  const idNo = id ? id.replace(/\D/g, '').replace(/^(\d{3})(\d{4})(\d{7})(\d)$/, '$1-$2-$3-$4') : ''
  const dobIso = dob ? parseDate(dob) : null, expIso = exp ? parseDate(exp) : null
  const checks: string[] = []
  if (idNo && !eidValid(idNo)) checks.push('The ID number fails its check digit. Read it again from the card.')
  if (idNo && dobIso && idNo.slice(4, 8) !== dobIso.slice(0, 4)) checks.push('The year in the ID number does not match the date of birth.')
  if (expIso && expIso < today()) checks.push('This Emirates ID has expired.')
  const dup = d.employees.find(e => e.eidNo === idNo || (name && e.name.toLowerCase() === name.trim().toLowerCase()))
  if (dup) checks.push(`${dup.name} (${dup.no}) is already on file.`)
  return { kind: 'eid', name: { value: (name ?? '').trim().replace(/\s+/g, ' '), sure: !!name }, idNo: { value: idNo, sure: !!idNo && eidValid(idNo) }, nationality: { value: (nat ?? '').trim(), sure: !!nat }, dob: { value: dobIso ?? '', sure: !!dobIso }, expiry: { value: expIso ?? '', sure: !!expIso }, sex: { value: (sex ?? '').toUpperCase(), sure: !!sex }, checks }
}
export function addEmployeeFromEid(d: Data, x: EidDraft, p: { designation: string; department: string; branchId: string; basic: number; housing?: number; transport?: number; joinDate?: string }, by: string): Employee {
  if (!x.name.value.trim()) fail('Enter the name as on the card.')
  if (!eidValid(x.idNo.value)) fail('Enter a valid Emirates ID number (784-YYYY-NNNNNNN-C).')
  if (!p.designation.trim()) fail('Enter the job title.')
  if (!(p.basic > 0)) fail('Enter the basic salary.')
  if (d.employees.some(e => e.eidNo === x.idNo.value)) fail('An employee with this Emirates ID is already on file.')
  const n = d.employees.length + 1
  const e: Employee = {
    id: uid('emp'), no: `EMP-${String(n).padStart(3, '0')}`, name: x.name.value.trim(), nationality: x.nationality.value || 'Not stated', department: p.department || 'Operations', designation: p.designation.trim(), branchId: p.branchId,
    joinDate: p.joinDate ?? today(), status: 'Active', email: '', phone: '', basic: round2(p.basic), housing: round2(p.housing ?? 0), transport: round2(p.transport ?? 0), other: 0,
    visaExpiry: x.expiry.value || today(), eidExpiry: x.expiry.value || today(), passportExpiry: '', laborCardNo: '', bank: '', iban: '', routingCode: '', leaveBalance: 0, advance: 0, eidNo: x.idNo.value,
  }
  d.employees.push(e)
  audit(d, by, e.id, e.no, 'Employee added from Emirates ID', `${e.name} · ${x.idNo.value}`)
  return e
}

/* ---------------- samples the demo can read ---------------- */
export function samples(d: Data): { id: string; label: string; kind: DocKind; text: string }[] {
  const s5 = d.suppliers.find(s => s.id === 's5'), s2 = d.suppliers.find(s => s.id === 's2')
  const openPo = d.pos.filter(p => p.supplierId === 's2' && p.status !== 'Received' && p.status !== 'Awaiting approval').sort((a, b) => b.date.localeCompare(a.date))[0]
    ?? d.pos.filter(p => p.status !== 'Received' && p.status !== 'Awaiting approval').sort((a, b) => b.date.localeCompare(a.date))[0]
  const poSup = d.suppliers.find(s => s.id === openPo?.supplierId) ?? s2
  const t = today(), dd = `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`
  // a valid Emirates ID number for 1994: 784-1994-5821637-C with the Luhn check digit worked out
  const base = '78419945821637'
  let c = 0; for (let k = 0; k <= 9; k++) if (eidValid(base + k)) { c = k; break }
  return [
    { id: 'bill', label: 'Freight invoice (photo)', kind: 'bill', text: `${s5?.name ?? 'Gulf Freight Clearing LLC'}\nP.O. Box 61230, Jebel Ali, Dubai\nTRN: ${s5?.trn || '100398765400003'}\n\nTAX INVOICE\nInvoice No: GFC-25107\nInvoice Date: ${dd}\nBill to: ${d.company.name}\n\nDescription: Customs clearing and delivery, 2 x 40ft containers, Jebel Ali to Al Quoz\nSub Total AED 3,400.00\nVAT 5% AED 170.00\nGrand Total AED 3,570.00\nPayment terms: 30 days` },
    { id: 'dn', label: 'Supplier delivery note (scan)', kind: 'delivery', text: `${poSup?.name ?? ''}\nDELIVERY NOTE\nDN No: DN-${(openPo?.no ?? 'PO-0000').slice(3)}-7\nDate: ${dd}\nYour order: ${openPo?.no ?? ''}\nDeliver to: ${d.warehouses.find(w => w.id === openPo?.wh)?.name ?? ''}\n\nItem                                   Qty\n${(openPo?.lines ?? []).filter(l => l.qty > l.received).map(l => `${l.sku}  ${d.items.find(i => i.sku === l.sku)?.name ?? ''}   ${Math.max(1, Math.round((l.qty - l.received) * 0.6))}`).join('\n')}\n\nReceived in good order: ________` },
    { id: 'eid', label: 'Emirates ID (front and back)', kind: 'eid', text: `United Arab Emirates\nFederal Authority for Identity and Citizenship\nResident Identity Card\nID Number: ${base.replace(/^(\d{3})(\d{4})(\d{7})$/, '$1-$2-$3')}-${c}\nName: Sanjay Pillai\nNationality: India\nDate of Birth: 14/03/1994\nSex: M\nExpiry Date: 22/08/2028\nIssuing Place: Dubai` },
  ]
}
