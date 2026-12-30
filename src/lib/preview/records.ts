/* Record previews (tooltip and preview card requirement, 13 Dec). One central definition for each kind of record that
 * can be previewed: what its card shows (picture or initials, name, code, status, a short description and a few key
 * fields) and what the details panel shows, in sections. Every value comes from the record as loaded; a value the
 * record does not have shows as "Not set", never a made-up one. Every field names who may see it, by the same module
 * permissions the rest of the app uses: sales staff never see cost, and bank details stay with Finance. */
import { unitBarcodes } from '../barcodes'
import { allowedCurrencies } from '../currency'
import type { Index } from '../engine'
import { invoiceBalance, stockShown, stockTotal } from '../engine'
import { billBalance } from '../accounting'
import { phoneShown } from '../phone'
import { itemAttrRows, itemCatPath } from '../catalogue'
import type { DrawerSpec } from '../store'
import type { Employee, Item, ModuleId, Party, PermAction } from '../types'
import { frozen } from '../freeze'

export type RecKind = 'item' | 'customer' | 'supplier' | 'employee' | 'warehouse'
export const REC_KINDS: RecKind[] = ['item', 'customer', 'supplier', 'employee', 'warehouse']

export interface PreviewField { label: string; value: string | null; tone?: 'neg' | 'pos' | 'muted'; testid?: string }
export interface PreviewSection { id: 'overview' | 'pricing' | 'inventory' | 'contacts' | 'balances' | 'bank' | 'history'; title: string; rows: PreviewField[]; note?: string }
export interface RecordPreview {
  kind: RecKind; id: string
  /** The kind in words, shown small above the name (Item, Customer, Vendor, Employee, Warehouse). */
  kindLabel: string
  name: string; code: string
  status: { label: string; tone: 'ok' | 'warn' | 'off' }
  /** The full description; the card shows the start of it and the details panel all of it. */
  description: string | null
  /** An item's own picture (or its family's), loaded from the server only when the card shows. */
  pictureId: string | null
  initials: string
  /** The few fields on the card. */
  fields: PreviewField[]
  /** The details panel, section by section. */
  sections: PreviewSection[]
  /** The record's full screen, opened on top of the current one (the document underneath keeps what was typed). */
  open: DrawerSpec | null
}

/** What the definitions read: the loaded books, and what this user may see. */
export interface PreviewCtx {
  idx: Index
  can: (m: ModuleId, a: PermAction) => boolean
  /** Branches this user works in; stock and history outside them are left out. */
  branches: string[] | 'all'
  fmtMoney: (v: number) => string
  fmtQty: (v: number) => string
  fmtDate: (iso: string) => string
}

/** Who may see what. Kept in one place so the card, the panel and the tests read the same rules. */
export const SEES = {
  item: (c: PreviewCtx) => c.can('inventory', 'view') || c.can('sales', 'view') || c.can('procurement', 'view') || c.can('finance', 'view'),
  sellingPrice: (c: PreviewCtx) => c.can('sales', 'view') || c.can('finance', 'view') || c.can('procurement', 'view') || c.can('inventory', 'create'),
  /** Cost and margin: Finance and buyers. Sales staff and storekeepers never see it. */
  cost: (c: PreviewCtx) => c.can('finance', 'view') || c.can('procurement', 'create'),
  stock: (c: PreviewCtx) => c.can('inventory', 'view'),
  customer: (c: PreviewCtx) => c.can('sales', 'view') || c.can('crm', 'view') || c.can('finance', 'view'),
  customerContacts: (c: PreviewCtx) => c.can('sales', 'view') || c.can('crm', 'view') || c.can('finance', 'view'),
  receivable: (c: PreviewCtx) => c.can('sales', 'view') || c.can('finance', 'view'),
  supplier: (c: PreviewCtx) => c.can('procurement', 'view') || c.can('finance', 'view'),
  supplierContacts: (c: PreviewCtx) => c.can('procurement', 'view') || c.can('finance', 'view'),
  /** What we owe a vendor and on what terms: Finance and buyers; a storekeeper receiving goods does not see it. */
  payable: (c: PreviewCtx) => c.can('finance', 'view') || c.can('procurement', 'create'),
  /** Bank details: Finance only (hidden from sales and warehouse). */
  bank: (c: PreviewCtx) => c.can('finance', 'view'),
  /** Anyone who meets an employee's name sees who they are; contact details and HR facts stay with HR. */
  employee: () => true,
  employeeHr: (c: PreviewCtx) => c.can('hr', 'view'),
  warehouse: (c: PreviewCtx) => c.can('inventory', 'view') || c.can('branches', 'view'),
  salesHistory: (c: PreviewCtx) => c.can('sales', 'view'),
  buyHistory: (c: PreviewCtx) => c.can('procurement', 'view'),
}

const NOT_SET = null
const v = (s: string | number | undefined | null) => (s === undefined || s === null || s === '' ? NOT_SET : String(s))
export const initialsOf = (name: string) => {
  // the first letters of the first two words that start with a letter: "LED Panel 12W" is LP, "Al Majaz Works" AM
  const all = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean)
  const w = all.filter(x => /^\p{L}/u.test(x))
  const use = w.length ? w : all
  return ((use[0]?.[0] ?? '?') + (use.length > 1 ? use[1][0] : (use[0]?.[1] ?? ''))).toUpperCase()
}
/** The start of a long description for the card: whole words, at most `max` characters. */
export function shortText(s: string | null, max = 140): { text: string; cut: boolean } | null {
  if (!s) return null
  const one = s.replace(/\s+/g, ' ').trim()
  if (one.length <= max) return { text: one, cut: false }
  const cut = one.slice(0, max)
  const at = cut.lastIndexOf(' ')
  return { text: (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[,;:.\s]+$/, '') + '…', cut: true }
}

const inBranch = (c: PreviewCtx, branchId: string | undefined) => c.branches === 'all' || !branchId || c.branches.includes(branchId)
const whsSeen = (c: PreviewCtx) => c.idx.data.warehouses.filter(w => inBranch(c, w.branchId))

function itemPreview(c: PreviewCtx, sku: string): RecordPreview | null {
  const it: Item | undefined = c.idx.items.get(sku)
  if (!it) return null
  const kindName = it.kind === 'service' ? 'Service' : it.kind === 'nonstock' ? 'Non-stock item' : 'Stock item'
  const stocked = it.kind !== 'service' && it.kind !== 'nonstock'
  const rows = stocked ? whsSeen(c).map(w => {
    const s = stockShown(c.idx, sku, w.id)
    return { w, on: s.onHand, res: s.committed, back: s.backOrder, avail: s.available }
  }).filter(r => r.on || r.back) : []
  const avail = stockTotal(rows.map(r => ({ onHand: r.on, committed: r.res }))).available
  const top = [...rows].sort((a, b) => b.avail - a.avail)
  const whText = !stocked ? 'Not kept in stock' : top.length ? top.slice(0, 2).map(r => `${r.w.name} (${c.fmtQty(r.avail)})`).join(', ') + (top.length > 2 ? ` +${top.length - 2} more` : '') : null
  const cat = itemCatPath(c.idx.data, it)
  const fields: PreviewField[] = [
    { label: 'SKU', value: it.sku, testid: 'pv-sku' },
    { label: 'Category', value: v(cat) },
    { label: 'Unit', value: v(it.uom) },
  ]
  if (SEES.sellingPrice(c)) fields.push({ label: 'Selling price', value: it.price ? c.fmtMoney(it.price) : NOT_SET, testid: 'pv-price' })
  if (SEES.stock(c) && stocked) fields.push({ label: 'Available stock', value: `${c.fmtQty(avail)} ${it.uom}`, tone: avail <= 0 ? 'neg' : undefined, testid: 'pv-avail' }, { label: 'Warehouse', value: whText, testid: 'pv-wh' })
  else if (SEES.stock(c)) fields.push({ label: 'Stock', value: 'Not kept in stock' })

  const sections: PreviewSection[] = [{ id: 'overview', title: 'Overview', rows: [
    { label: 'SKU', value: it.sku }, { label: 'Name', value: it.name }, { label: 'Type', value: kindName },
    { label: 'Category', value: v(cat) }, { label: 'Brand', value: v(it.brand) }, { label: 'Unit', value: v(it.uom) },
    ...itemAttrRows(c.idx.data, it).map(([label, value]) => ({ label, value })),
    { label: 'Barcode', value: v(unitBarcodes(it, it.uom).join(', ')) }, { label: 'Part number', value: v(it.partNumber) },
    { label: 'HS code', value: v(it.hsCode) }, { label: 'Country of origin', value: v(it.origin) },
    { label: 'Status', value: it.inactive ? 'Inactive' : 'Active' },
  ] }]
  const pricing: PreviewField[] = []
  if (SEES.sellingPrice(c)) {
    pricing.push({ label: 'Selling price', value: it.price ? `${c.fmtMoney(it.price)} per ${it.uom}` : NOT_SET })
    if (it.minPrice) pricing.push({ label: 'Bottom price', value: c.fmtMoney(it.minPrice) })
    for (const u of it.uoms ?? []) if (u.price) pricing.push({ label: `Price per ${u.uom}`, value: c.fmtMoney(u.price) })
  }
  if (SEES.cost(c)) pricing.push({ label: 'Standard cost', value: it.cost ? c.fmtMoney(it.cost) : NOT_SET, testid: 'pv-cost' })
  if (pricing.length) sections.push({ id: 'pricing', title: 'Pricing', rows: pricing })
  if (SEES.stock(c) && stocked) sections.push({ id: 'inventory', title: 'Inventory', rows: [
    { label: 'Available', value: `${c.fmtQty(avail)} ${it.uom}`, tone: avail <= 0 ? 'neg' : undefined },
    { label: 'Reorder level', value: it.reorderLevel ? `${c.fmtQty(it.reorderLevel)} ${it.uom}` : NOT_SET },
    ...top.map(r => ({ label: r.w.name, value: `${c.fmtQty(r.on)} on hand · ${c.fmtQty(r.res)} reserved · ${c.fmtQty(r.avail)} available${r.back ? ` · ${c.fmtQty(r.back)} back order` : ''}` })),
  ], note: top.length ? undefined : 'No stock at the locations you work in.' })
  const hist: PreviewField[] = []
  if (SEES.salesHistory(c)) for (const so of c.idx.data.salesOrders.filter(o => o.lines.some(l => l.sku === sku)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4))
    hist.push({ label: `${so.no} · ${c.fmtDate(so.date)}`, value: `Sales order to ${c.idx.customers.get(so.customerId)?.name ?? so.customerId}` })
  if (SEES.buyHistory(c)) for (const po of c.idx.data.pos.filter(o => o.lines.some(l => l.sku === sku)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4))
    hist.push({ label: `${po.no} · ${c.fmtDate(po.date)}`, value: `Purchase order from ${c.idx.suppliers.get(po.supplierId)?.name ?? po.supplierId}` })
  if (SEES.salesHistory(c) || SEES.buyHistory(c)) sections.push({ id: 'history', title: 'History', rows: hist, note: hist.length ? undefined : 'No orders with this item yet.' })
  return {
    kind: 'item', id: sku, kindLabel: 'Item', name: it.name, code: it.sku,
    status: it.inactive ? { label: 'Inactive', tone: 'off' } : { label: kindName, tone: 'ok' },
    description: v(it.description), pictureId: it.pictureId ?? it.familyPictureId ?? null, initials: initialsOf(it.name),
    fields, sections, open: { kind: 'item', sku },
  }
}

function partyPreview(c: PreviewCtx, side: 'customer' | 'supplier', id: string): RecordPreview | null {
  const p: Party | undefined = (side === 'customer' ? c.idx.customers : c.idx.suppliers).get(id)
  if (!p) return null
  const cust = side === 'customer'
  const seesContacts = cust ? SEES.customerContacts(c) : SEES.supplierContacts(c)
  const status: RecordPreview['status'] = p.inactive ? { label: 'Inactive', tone: 'off' } : cust && frozen(c.idx.data, id) ? { label: 'Frozen', tone: 'warn' } : cust && p.onStop ? { label: 'On stop', tone: 'warn' } : { label: 'Active', tone: 'ok' }
  const fields: PreviewField[] = []
  if (cust) fields.push({ label: 'Company name', value: p.name })
  if (seesContacts) fields.push({ label: 'Primary contact', value: v(p.contact) }, { label: 'Email', value: v(p.email) }, { label: 'Phone', value: v(phoneShown(p.phone, p.phoneCode)) })
  const terms = p.paymentTermsId ? (c.idx.data.paymentTerms ?? []).find(t => t.id === p.paymentTermsId)?.name : undefined
  const termsText = terms ?? (p.creditDays ? `${p.creditDays} days` : null)
  // what is owed, from the open documents the app already holds (the same sums as the customer and supplier screens)
  const invs = cust ? c.idx.data.invoices.filter(i => i.customerId === id) : []
  const bills = cust ? [] : c.idx.data.bills.filter(b => b.supplierId === id)
  const owed = cust ? invs.reduce((s, i) => s + invoiceBalance(i), 0) : bills.reduce((s, b) => s + billBalance(b), 0)
  const today = new Date().toISOString().slice(0, 10)
  const overdue = cust ? invs.filter(i => i.dueDate < today).reduce((s, i) => s + Math.max(0, invoiceBalance(i)), 0) : bills.filter(b => b.dueDate < today).reduce((s, b) => s + Math.max(0, billBalance(b)), 0)
  const seesMoney = cust ? SEES.receivable(c) : SEES.payable(c)
  if (!cust && SEES.payable(c)) fields.push({ label: 'Payment terms', value: termsText })
  if (seesMoney) fields.push({ label: cust ? 'Outstanding balance' : 'Outstanding payable', value: c.fmtMoney(owed), tone: overdue > 0.005 ? 'neg' : undefined, testid: 'pv-owed' })

  const place = [p.address, p.address2, p.city, p.state, p.country].filter(Boolean).join(', ')
  const sections: PreviewSection[] = [{ id: 'overview', title: 'Overview', rows: [
    { label: 'Code', value: p.code }, { label: cust ? 'Company name' : 'Name', value: p.name },
    { label: 'TRN', value: v(p.trn) }, { label: 'Currency', value: p.currency || 'AED' }, ...(allowedCurrencies(p) ? [{ label: 'Allowed currencies', value: allowedCurrencies(p)!.join(', ') }] : []),
    ...(cust ? [{ label: 'Credit limit', value: p.creditLimit ? c.fmtMoney(p.creditLimit) : 'No limit' }] : []),
    { label: 'Status', value: status.label },
  ] }]
  if (seesContacts) sections.push({ id: 'contacts', title: 'Contacts', rows: [
    { label: 'Primary contact', value: v(p.contact) }, { label: 'Email', value: v(p.email) }, { label: 'Phone', value: v(phoneShown(p.phone, p.phoneCode)) },
    { label: 'Address', value: v(place) }, { label: 'PO box', value: v(p.poBox) },
  ] })
  if (seesMoney) sections.push({ id: 'balances', title: cust ? 'Receivable' : 'Payable', rows: [
    { label: cust ? 'Outstanding balance' : 'Outstanding payable', value: c.fmtMoney(owed) },
    { label: 'Overdue', value: c.fmtMoney(overdue), tone: overdue > 0.005 ? 'neg' : undefined },
    { label: 'Payment terms', value: termsText },
  ] })
  if (!cust && SEES.bank(c)) sections.push({ id: 'bank', title: 'Bank details', rows: [
    { label: 'Bank', value: v(p.bankName) }, { label: 'Account name', value: v(p.bankAccountName) }, { label: 'Account number', value: v(p.bankAccountNo) },
    { label: 'IBAN', value: v(p.iban) }, { label: 'SWIFT / BIC', value: v(p.swift) },
  ] })
  const hist: PreviewField[] = []
  if (cust && SEES.receivable(c)) for (const i of [...invs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5))
    hist.push({ label: `${i.no} · ${c.fmtDate(i.date)}`, value: `Invoice ${c.fmtMoney(i.total)}, ${c.fmtMoney(invoiceBalance(i))} due` })
  if (!cust && SEES.buyHistory(c)) for (const po of c.idx.data.pos.filter(x => x.supplierId === id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5))
    hist.push({ label: `${po.no} · ${c.fmtDate(po.date)}`, value: `Purchase order, ${po.status}` })
  if (cust ? SEES.receivable(c) : SEES.buyHistory(c)) sections.push({ id: 'history', title: 'History', rows: hist, note: hist.length ? undefined : cust ? 'No invoices yet.' : 'No purchase orders yet.' })
  return {
    kind: side, id, kindLabel: cust ? 'Customer' : 'Vendor', name: p.name, code: p.code, status,
    description: null, pictureId: null, initials: initialsOf(p.name), fields, sections,
    open: { kind: 'party', type: cust ? 'customers' : 'suppliers', id },
  }
}

function employeePreview(c: PreviewCtx, id: string): RecordPreview | null {
  const e: Employee | undefined = c.idx.data.employees.find(x => x.id === id)
  return e ? employeeCard(c, e) : null
}
/** The facts an employee card shows, as the server's HR record gives them (loaded when the card opens). */
export type EmployeeFacts = Pick<Employee, 'id' | 'no' | 'name' | 'department' | 'designation' | 'branchId' | 'joinDate' | 'status' | 'email' | 'phone'>
export function employeeFromServer(e: { id: string; empNo: string; name: string; department: string; designation: string; branchId: string; joinDate: string; status: 'Active' | 'Left'; email: string; phone: string; onLeave?: boolean }): EmployeeFacts {
  return { id: e.id, no: e.empNo, name: e.name, department: e.department, designation: e.designation, branchId: e.branchId, joinDate: e.joinDate, status: e.status === 'Left' ? 'Left' : e.onLeave ? 'On leave' : 'Active', email: e.email, phone: e.phone }
}
export function employeeCard(c: PreviewCtx, e: EmployeeFacts): RecordPreview {
  const id = e.id
  const hr = SEES.employeeHr(c)
  const fields: PreviewField[] = [
    { label: 'Employee ID', value: v(e.no) }, { label: 'Department', value: v(e.department) }, { label: 'Designation', value: v(e.designation) },
  ]
  if (hr) fields.push({ label: 'Work contact', value: v([e.email, e.phone].filter(Boolean).join(' · ')) })
  const sections: PreviewSection[] = [{ id: 'overview', title: 'Overview', rows: [
    { label: 'Employee ID', value: v(e.no) }, { label: 'Name', value: e.name }, { label: 'Department', value: v(e.department) },
    { label: 'Designation', value: v(e.designation) }, { label: 'Branch', value: v(c.idx.branches.get(e.branchId)?.name) },
    ...(hr ? [{ label: 'Joined', value: e.joinDate ? c.fmtDate(e.joinDate) : NOT_SET }, { label: 'Status', value: e.status }] : []),
  ] }]
  if (hr) sections.push({ id: 'contacts', title: 'Contacts', rows: [{ label: 'Work email', value: v(e.email) }, { label: 'Work phone', value: v(e.phone) }] })
  return {
    kind: 'employee', id, kindLabel: 'Employee', name: e.name, code: e.no,
    status: e.status === 'Left' ? { label: 'Left', tone: 'off' } : e.status === 'On leave' ? { label: 'On leave', tone: 'warn' } : { label: 'Active', tone: 'ok' },
    description: null, pictureId: null, initials: initialsOf(e.name), fields, sections,
    open: hr ? { kind: 'employee', id } : null,
  }
}

function warehousePreview(c: PreviewCtx, id: string): RecordPreview | null {
  const w = c.idx.whs.get(id)
  if (!w) return null
  const br = c.idx.branches.get(w.branchId)
  let lines = 0
  if (SEES.stock(c)) for (const [k, q] of c.idx.balance) if (q > 0 && k.endsWith(`|${id}`)) lines++
  const fields: PreviewField[] = [{ label: 'Code', value: v(w.code) }, { label: 'Branch', value: v(br?.name) }, { label: 'City', value: v(br?.city) }]
  if (SEES.stock(c)) fields.push({ label: 'Items in stock', value: c.fmtQty(lines) })
  return {
    kind: 'warehouse', id, kindLabel: w.subcontractor ? 'Stock at a subcontractor' : 'Warehouse', name: w.name, code: w.code,
    status: { label: inBranch(c, w.branchId) ? 'Your branch' : 'Other branch', tone: 'ok' },
    description: null, pictureId: null, initials: initialsOf(w.name), fields,
    sections: [{ id: 'overview', title: 'Overview', rows: fields }], open: null,
  }
}

/** The definitions, by kind: who may see a card at all, and how it is built. */
export const RECORD_PREVIEWS: Record<RecKind, { label: string; may: (c: PreviewCtx) => boolean; build: (c: PreviewCtx, id: string) => RecordPreview | null }> = {
  item: { label: 'Item', may: SEES.item, build: itemPreview },
  customer: { label: 'Customer', may: SEES.customer, build: (c, id) => partyPreview(c, 'customer', id) },
  supplier: { label: 'Vendor', may: SEES.supplier, build: (c, id) => partyPreview(c, 'supplier', id) },
  employee: { label: 'Employee', may: SEES.employee, build: employeePreview },
  warehouse: { label: 'Warehouse', may: SEES.warehouse, build: warehousePreview },
}

export type PreviewResult = { ok: true; rec: RecordPreview } | { ok: false; reason: 'denied' | 'missing' }
export function buildPreview(c: PreviewCtx, kind: RecKind, id: string): PreviewResult {
  const def = RECORD_PREVIEWS[kind]
  if (!def.may(c)) return { ok: false, reason: 'denied' }
  const rec = def.build(c, id)
  return rec ? { ok: true, rec } : { ok: false, reason: 'missing' }
}

/** A cache of built previews for one set of loaded books: a card shown again is not built again, and a change to the
 *  books (a new idx) starts a fresh cache, so a preview never shows figures older than the screen. */
export function previewCache() {
  let of: Index | null = null
  const m = new Map<string, PreviewResult>()
  return (c: PreviewCtx, kind: RecKind, id: string): PreviewResult => {
    if (of !== c.idx) { of = c.idx; m.clear() }
    const k = `${kind}:${id}`
    let r = m.get(k)
    if (!r) { r = buildPreview(c, kind, id); m.set(k, r) }
    return r
  }
}

/* ---------- finding the record behind a name on the screen ---------- */

/** The record named by a link's words, for links drawn without a data-rec mark: an item code (LED-12, or
 *  "LED-12 · LED Panel"), an item, customer, vendor, employee or warehouse name. A name that is both a customer and a
 *  vendor goes to the side of the screen it is on. */
export function recordNamed(idx: Index, words: string, prefer: 'customer' | 'supplier' = 'customer'): { kind: RecKind; id: string } | null {
  const s = words.replace(/\s+/g, ' ').trim()
  if (!s || s.length > 120) return null
  const n = names(idx)
  const code = s.split(' · ')[0]
  if (idx.items.has(s)) return { kind: 'item', id: s }
  if (code !== s && idx.items.has(code)) return { kind: 'item', id: code }
  const low = s.toLocaleLowerCase()
  const c = n.customers.get(low), sp = n.suppliers.get(low)
  if (c && sp) return prefer === 'supplier' ? { kind: 'supplier', id: sp } : { kind: 'customer', id: c }
  if (c) return { kind: 'customer', id: c }
  if (sp) return { kind: 'supplier', id: sp }
  const it = n.items.get(low); if (it) return { kind: 'item', id: it }
  const e = n.employees.get(low); if (e) return { kind: 'employee', id: e }
  const w = n.warehouses.get(low); if (w) return { kind: 'warehouse', id: w }
  return null
}
const nameMaps = new WeakMap<Index, ReturnType<typeof makeNames>>()
function names(idx: Index) { let m = nameMaps.get(idx); if (!m) { m = makeNames(idx); nameMaps.set(idx, m) } return m }
function makeNames(idx: Index) {
  // a name used by two records of the same kind is left out: the card must never show the wrong one
  const uniq = <T,>(list: T[], name: (x: T) => string[], id: (x: T) => string) => {
    const m = new Map<string, string | null>()
    for (const x of list) for (const k of name(x)) { const kk = k.toLocaleLowerCase().trim(); if (!kk) continue; m.set(kk, m.has(kk) && m.get(kk) !== id(x) ? null : id(x)) }
    return new Map([...m].filter((e): e is [string, string] => e[1] !== null))
  }
  return {
    items: uniq([...idx.items.values()], i => [i.name], i => i.sku),
    customers: uniq([...idx.customers.values()], p => [p.name, p.code], p => p.id),
    suppliers: uniq([...idx.suppliers.values()], p => [p.name, p.code], p => p.id),
    employees: uniq(idx.data.employees, e => [e.name], e => e.id),
    warehouses: uniq(idx.data.warehouses, w => [w.name], w => w.id),
  }
}

/** The kind of record a dropdown lists, from its options' values: most of them are ids of that kind. */
export function listKind(idx: Index, values: string[]): RecKind | null {
  const vals = values.filter(x => x && !x.startsWith('__')).slice(0, 12)
  if (vals.length < 1) return null
  const share = (has: (x: string) => boolean) => vals.filter(has).length / vals.length
  const ws = new Set(idx.data.warehouses.map(w => w.id)), es = new Set(idx.data.employees.map(e => e.id))
  const tries: [RecKind, (x: string) => boolean][] = [['item', x => idx.items.has(x)], ['customer', x => idx.customers.has(x)], ['supplier', x => idx.suppliers.has(x)], ['employee', x => es.has(x)], ['warehouse', x => ws.has(x)]]
  for (const [k, has] of tries) if (share(has) >= 0.8) return k
  return null
}
