/* Group companies: several legal entities in one system, each owning branches; inter-company charges raise a
   matching sales invoice and purchase bill; consolidated profit and loss removes them.
   Ideas from ERPNext's multi-company setup, Inter Company Invoice and consolidated financial statements; our own code. */
import type { Data, Invoice, Bill } from './types'
import type { Index } from './engine'
import { PostingError, nextNo, assertVatOpen } from './engine'
import type { JournalEntry } from './accounting'
import { createExpenseBill } from './accounting'
import { audit } from './approvals'
import { pnlByCostCentre, HO } from './control'
import { addDays, round2, today, uid } from './util'
import { COUNTRY_PACKS, type CountryId, type CountryPack } from './country'
import { rateOn } from './currency'

const fail = (m: string): never => { throw new PostingError(m) }
export const IC_ACC = { income: '4060', expense: '6970' }

export interface Entity { id: string; name: string; legalName: string; trn: string; branches: string[]; head?: boolean; customerId: string; supplierId: string
  /** The country the company is registered in (blank: UAE). Its pack sets the tax number, sales tax and the currency its own books are read in. */
  country?: CountryId }
export interface InterCo { id: string; no: string; date: string; fromId: string; toId: string; memo: string; net: number; invoiceId: string; billId: string }

export const entities = (d: Data) => d.entities ?? []
/** The legal entity a branch (or Head Office) belongs to. */
export function entityOf(d: Data, cc?: string): Entity | undefined {
  const list = entities(d)
  if (!cc || cc === HO) return list.find(e => e.head) ?? list[0]
  return list.find(e => e.branches.includes(cc)) ?? list.find(e => e.head) ?? list[0]
}
export const entityPack = (e: Entity): CountryPack => COUNTRY_PACKS.find(p => p.id === (e.country ?? 'ae')) ?? COUNTRY_PACKS[0]
/** An amount kept in AED, read in the company's own currency at the rate on a date (QAR for a Qatar company). */
export function inLocal(d: Data, e: Entity, aed: number, date = today()) {
  const cur = entityPack(e).currency
  if (cur === 'AED') return { currency: 'AED', amount: aed, rate: 1 }
  const rate = rateOn(d, cur, date)
  return { currency: cur, amount: rate ? round2(aed / rate) : 0, rate }
}
const ent = (d: Data, id: string) => entities(d).find(e => e.id === id) ?? fail('Company not found.')

/** A new company in the group, with its own customer and supplier record for trading with the others. */
export function addEntity(d: Data, p: { name: string; legalName: string; trn: string; branches: string[]; id?: string; country?: CountryId }, by: string): Entity {
  const name = p.name.trim(); if (!name) fail('Name the company.')
  const pack = COUNTRY_PACKS.find(x => x.id === (p.country ?? 'ae')) ?? fail('Choose the country.')
  if (!pack.tax.idPattern.test(p.trn.trim())) fail(`The ${pack.tax.idLabel} has ${pack.tax.idHint}.`)
  if (entities(d).some(e => e.trn === p.trn.trim())) fail(`Another company already uses that ${pack.tax.idLabel}.`)
  if (entities(d).some(e => e.name.toLowerCase() === name.toLowerCase())) fail(`${name} already exists.`)
  const e: Entity = { id: p.id ?? uid('ent'), name, legalName: p.legalName.trim() || name, trn: p.trn.trim(), branches: [], customerId: '', supplierId: '', ...(pack.id !== 'ae' ? { country: pack.id } : {}) }
  const code = (prefix: string, n: number) => `${prefix}-${String(n + 1).padStart(3, '0')}`
  const abroad = pack.id !== 'ae'
  const party = { name: `${e.legalName} (group)`, contact: 'Group finance', phone: d.company.phone, email: d.company.email, city: abroad ? pack.name : 'Dubai', trn: abroad ? '' : e.trn, creditDays: 30, internal: e.id,
    ...(abroad ? { vatTreatment: 'zero' as const, country: pack.id.toUpperCase() } : {}) }
  const c = { id: uid('c'), code: code('C', d.customers.length), ...party, stage: 'Customer' as const }
  const s = { id: uid('s'), code: code('S', d.suppliers.length), ...party, ...(abroad ? { vatTreatment: 'overseas' as const } : {}) }
  d.customers.push(c); d.suppliers.push(s)
  e.customerId = c.id; e.supplierId = s.id
  d.entities = [...entities(d), e]
  for (const b of p.branches) moveBranch(d, b, e.id, by, true)
  audit(d, by, e.id, e.name, 'Group company added', `${pack.flag} ${pack.name} · ${pack.tax.idLabel} ${e.trn}`)
  return e
}
/** Each branch belongs to exactly one company. */
export function moveBranch(d: Data, branchId: string, toId: string, by: string, quiet = false) {
  const b = d.branches.find(x => x.id === branchId) ?? fail('Branch not found.')
  const to = ent(d, toId)
  const from = entities(d).find(e => e.branches.includes(branchId))
  if (from?.id === toId) return
  if (from && from.branches.length === 1 && !from.head) fail(`${b.name} is the only branch of ${from.name}. Give it another branch first.`)
  if (from) from.branches = from.branches.filter(x => x !== branchId)
  to.branches = [...to.branches, branchId]
  if (!quiet) audit(d, by, to.id, to.name, 'Branch moved', `${b.name}${from ? ` from ${from.name}` : ''}`)
}

/** One company charges another: a sales invoice in the seller and the matching purchase bill in the buyer. */
export function interCompanyCharge(d: Data, p: { fromId: string; toId: string; net: number; memo: string; date?: string }, by: string): InterCo {
  const from = ent(d, p.fromId), to = ent(d, p.toId)
  if (from.id === to.id) fail('Choose two different companies.')
  if (!(p.net > 0)) fail('Enter an amount above zero.')
  if (!p.memo.trim()) fail('Say what the charge is for.')
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The charge')
  const no = nextNo(d, 'IC')
  // VAT only when both companies are in the UAE: a charge to a Qatar company is an export of services (zero-rated), and Qatar has no VAT
  const local = entityPack(from).id === 'ae' && entityPack(to).id === 'ae'
  const net = round2(p.net), vat = local ? round2(net * d.company.vatRate) : 0
  const inv: Invoice = { id: uid('inv'), no: nextNo(d, 'INV'), date, dueDate: addDays(date, 30), customerId: to.customerId, branchId: from.branches[0] ?? 'BR-DXB', net, vat, total: round2(net + vat), paid: 0,
    serviceLines: [{ description: `${p.memo.trim()} (${no})`, qty: 1, price: net }], interco: no }
  d.invoices.push(inv)
  const bill: Bill = createExpenseBill(d, { supplierId: from.supplierId, supplierRef: inv.no, account: IC_ACC.expense, net, date, memo: `${p.memo.trim()} (${no})`, branchId: to.branches[0] })
  bill.interco = no
  // a company outside the UAE pays no UAE VAT on what it buys
  if (entityPack(to).id !== 'ae') { bill.vat = 0; bill.total = bill.net; delete bill.rcm }
  const ic: InterCo = { id: uid('ic'), no, date, fromId: from.id, toId: to.id, memo: p.memo.trim(), net, invoiceId: inv.id, billId: bill.id }
  d.interCos = [...(d.interCos ?? []), ic]
  audit(d, by, ic.id, no, 'Inter-company charge', `${from.name} → ${to.name} · ${inv.no} / ${bill.no} · AED ${net.toFixed(2)}${local ? '' : ' · no VAT (cross-border)'}`)
  return ic
}

/** Profit and loss per company, the inter-company lines removed, and the group total. */
export function groupPnl(idx: Index, entries: JournalEntry[], from: string, to: string) {
  const d = idx.data
  const r = pnlByCostCentre(idx, entries, from, to)
  const list = entities(d)
  const ofCc = (cc: string) => entityOf(d, cc)?.id ?? ''
  const IC = new Set([IC_ACC.income, IC_ACC.expense])
  const lines = r.lines.map(l => {
    const by: Record<string, number> = Object.fromEntries(list.map(e => [e.id, 0]))
    for (const [cc, v] of Object.entries(l.by)) by[ofCc(cc)] = round2((by[ofCc(cc)] ?? 0) + v)
    const elim = IC.has(l.code) ? -l.total : 0
    return { code: l.code, name: l.name, type: l.type, by, elim, group: round2(l.total + elim) }
  })
  const sum = (type: string, f: (l: typeof lines[number]) => number) => round2(lines.filter(l => l.type === type).reduce((s, l) => s + f(l), 0))
  const col = (f: (l: typeof lines[number]) => number) => round2(sum('Income', f) - sum('Expense', f))
  const profit: Record<string, number> = Object.fromEntries(list.map(e => [e.id, col(l => l.by[e.id] ?? 0)]))
  return { entities: list, lines, profit, elimIncome: -sum('Income', l => l.elim), elimExpense: -sum('Expense', l => l.elim), elimProfit: col(l => l.elim), groupProfit: col(l => l.group),
    income: Object.fromEntries(list.map(e => [e.id, sum('Income', l => l.by[e.id] ?? 0)])), groupIncome: sum('Income', l => l.group) }
}

/** What each company owes the others, from open inter-company invoices. */
export function interBalances(d: Data) {
  const out: { fromId: string; toId: string; owed: number; open: number }[] = []
  for (const ic of d.interCos ?? []) {
    const inv = d.invoices.find(i => i.id === ic.invoiceId)
    const bal = inv ? round2(inv.total - inv.paid) : 0
    const row = out.find(x => x.fromId === ic.fromId && x.toId === ic.toId) ?? (out.push({ fromId: ic.fromId, toId: ic.toId, owed: 0, open: 0 }), out[out.length - 1])
    row.owed = round2(row.owed + bal); if (bal > 0.005) row.open += 1
  }
  return out
}

/* ---------------- demo data ---------------- */
export function seedGroup(d: Data, T: string) {
  d.entities = [{ id: 'ent-main', name: 'Marwa Coast Trading', legalName: d.company.legalName, trn: d.company.trn, branches: [], head: true, customerId: '', supplierId: '' }]
  d.interCos = []
  // the head company trades with the others through its own customer / supplier records too
  const head = d.entities[0]
  const party = { name: `${head.legalName} (group)`, contact: 'Group finance', phone: d.company.phone, email: d.company.email, city: 'Dubai', trn: head.trn, creditDays: 30, internal: head.id }
  d.customers.push({ id: 'c-grp1', code: `C-${String(d.customers.length + 1).padStart(3, '0')}`, ...party, stage: 'Customer' })
  d.suppliers.push({ id: 's-grp1', code: `S-${String(d.suppliers.length + 1).padStart(3, '0')}`, ...party })
  head.customerId = 'c-grp1'; head.supplierId = 's-grp1'
  head.branches = d.branches.map(b => b.id)
  const auh = addEntity(d, { name: 'Marwa Coast Abu Dhabi', legalName: 'Marwa Coast Electrical Abu Dhabi LLC', trn: '100458270400003', branches: ['BR-AUH'], id: 'ent-auh' }, 'u1')
  // a monthly shared-services fee from head office to Abu Dhabi
  for (const back of [62, 32, 2]) {
    const date = addDays(T, -back)
    try { interCompanyCharge(d, { fromId: head.id, toId: auh.id, net: 8500, memo: `Shared services fee ${date.slice(0, 7)}`, date }, 'u2') } catch { /* period closed */ }
  }
  // Abu Dhabi recharges the warehouse space it lends the head company
  try { interCompanyCharge(d, { fromId: auh.id, toId: head.id, net: 3200, memo: 'Mussafah storage recharge', date: addDays(T, -20) }, 'u2') } catch { /* period closed */ }
}
