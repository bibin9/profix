import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID, createHash } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo, nextCode } from '../numbering.js'
import { D, r2, r4, Decimal } from '../money.js'
import { postJournal, type PostLine } from '../ledger.js'
import { itemPosting } from '../itemLedger.js'
import { stockIn, today } from '../stock.js'
import { ensureListValue } from '../lists.js'
import { readTally, readTallySales, TALLY_ROOTS, TALLY_UNITS, type TallyFile, type TallySalesFile } from '../tally.js'
import { nodeFor } from '../catalogue.js'
import { wrongWayRound } from '../packPrices.js'
import { me } from '../app.js'

export const ImportIn = z.object({
  xml: z.string().min(20).max(30_000_000),
  /** The go-live date: opening balances and stock are dated this day. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Which warehouse each Tally godown's stock goes to; unmatched godowns go to defaultWh. */
  godownMap: z.record(z.string(), z.string()).default({}),
  defaultWh: z.string().optional(),
  /** Branch for opening invoices, bills and balances. */
  branchId: z.string().optional(),
  /** Masters only: customers, suppliers, ledgers and items, with no balance or stock. The balances come later, in a second import. */
  bring: z.enum(['all', 'masters']).default('all'),
})
type ImportInT = z.infer<typeof ImportIn>
/** One import per file, and one more for its masters alone: the masters first and the balances at go-live can be the same file. */
const fileHash = (b: ImportInT) => createHash('sha256').update(b.xml).update(b.bring === 'masters' ? '|masters' : '').digest('hex')

/** The main group of our chart of accounts each of Tally's own groups belongs with. */
const GROUP_OF: Record<string, string> = {
  'bank accounts': 'g-bank', 'cash-in-hand': 'g-cash', 'current assets': 'g-current-assets', 'deposits (asset)': 'g-deposits', 'loans & advances (asset)': 'g-loans-adv', 'fixed assets': 'g-fixed',
  investments: 'g-investments', 'misc. expenses (asset)': 'g-current-assets', 'capital account': 'g-capital', 'reserves & surplus': 'g-reserves', 'current liabilities': 'g-current-liab',
  'duties & taxes': 'g-duties', provisions: 'g-provisions', 'loans (liability)': 'g-loans', 'bank od a/c': 'g-loans', 'bank occ a/c': 'g-loans', 'secured loans': 'g-loans', 'unsecured loans': 'g-loans',
  'suspense a/c': 'g-current-liab', 'branch / divisions': 'g-current-liab', 'sales accounts': 'g-sales', 'direct incomes': 'g-direct-inc', 'indirect incomes': 'g-indirect-inc',
  'purchase accounts': 'g-purchase', 'direct expenses': 'g-direct-exp', 'indirect expenses': 'g-indirect-exp',
}
/** Accounts only documents post to: a Tally ledger of the same name gets an account of its own. */
const DOC_ONLY = new Set(['ar', 'ap', 'inventory', 'grni', 'transit', 'opening', 'customer_advance', 'supplier_advance', 'inter_branch'])

const ACCOUNT_BASE = { Asset: 1700, Liability: 2500, Equity: 3500, Income: 4600, Expense: 7000 } as const
const lc = (s: string) => s.trim().toLowerCase()
/** An amount inside a sentence: 22,943.50. */
const said = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const S = (n: number | Decimal) => r2(D(n)).toFixed(2)
/** Sum amounts read from Tally in exact decimals (adding them as binary numbers can be off by a fil on large files). */
const dsum = (xs: (number | string)[]) => xs.reduce<Decimal>((t, x) => t.plus(D(x)), D(0))

export interface SalesRow { date: string; voucherNo: string; partyId: string; partyName: string; sku: string; itemName: string; qty: string; unit: string; rate: string; discount: string; amount: string }
/** Match a Day Book's sales to PROfixs customers and items by name; what does not match is listed, never guessed. */
export async function planSales(tx: Tx, p: Principal, t: TallySalesFile) {
  const parties = new Map((await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND kind='customer'`, [p.companyId])).rows.map(r => [lc(r.name), r.id]))
  const items = (await tx.query<{ sku: string; name: string; old: string | null }>('SELECT sku, name, old_code AS old FROM item WHERE company_id=$1', [p.companyId])).rows
  const byName = new Map(items.map(i => [lc(i.name), i.sku])), byOld = new Map(items.filter(i => i.old).map(i => [lc(i.old!), i.sku]))
  const rows: SalesRow[] = [], noParty = new Map<string, number>(), noItem = new Map<string, number>()
  const errors: string[] = [], warnings: string[] = []
  let undated = 0
  for (const s of t.sales) {
    if (!s.date) { undated++; continue }
    const pid = parties.get(lc(s.party))
    for (const l of s.lines) {
      const sku = byName.get(lc(l.item)) ?? byOld.get(lc(l.item))
      if (!pid) { noParty.set(s.party, (noParty.get(s.party) ?? 0) + 1); continue }
      if (!sku) { noItem.set(l.item, (noItem.get(l.item) ?? 0) + 1); continue }
      rows.push({ date: s.date, voucherNo: s.voucherNo.slice(0, 60), partyId: pid, partyName: s.party.slice(0, 200), sku, itemName: l.item.slice(0, 200), qty: r4(D(l.qty)).toFixed(4), unit: l.unit.slice(0, 20),
        rate: r4(D(l.rate)).toFixed(4), discount: Math.min(99.9999, l.discount).toFixed(4), amount: S(l.amount) })
    }
  }
  if (!t.sales.length) errors.push('No sales vouchers were found in this file. Export the Day Book (Display › Day Book) for the period, not the masters.')
  else if (!rows.length) errors.push('None of the sales lines match a customer and an item in PROfixs. Import the Tally masters first (customers and items), then this file.')
  if (undated) warnings.push(`${undated} voucher(s) without a date are left out.`)
  const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  const some = (m: Map<string, number>) => [...m.keys()].slice(0, 8).join(', ') + (m.size > 8 ? ', …' : '')
  if (noParty.size) warnings.push(`${total(noParty)} line(s) left out: customer not in PROfixs (${some(noParty)}).`)
  if (noItem.size) warnings.push(`${total(noItem)} line(s) left out: item not in PROfixs (${some(noItem)}).`)
  if (t.skipped.cancelled) warnings.push(`${t.skipped.cancelled} cancelled or optional voucher(s) left out.`)
  const dates = rows.map(r => r.date).sort()
  return {
    tallyCompany: t.company, rows, errors, warnings, from: dates[0] ?? null, to: dates.at(-1) ?? null,
    counts: { vouchers: new Set(rows.map(r => `${r.date}|${r.voucherNo}`)).size, lines: rows.length, customers: new Set(rows.map(r => r.partyId)).size, items: new Set(rows.map(r => r.sku)).size,
      skippedLines: total(noParty) + total(noItem), otherVouchers: t.skipped.otherTypes },
    unmatchedCustomers: [...noParty.keys()].slice(0, 50), unmatchedItems: [...noItem.keys()].slice(0, 50),
    sample: rows.slice(0, 10).map(r => ({ date: r.date, voucherNo: r.voucherNo, customer: r.partyName, sku: r.sku, item: r.itemName, qty: r.qty, rate: r.rate })),
  }
}

/** Write sales lines to the read-only history, in batches of 500 rows, one statement each. */
export async function keepSales(tx: Tx, companyId: string, importId: string, rows: SalesRow[], source: 'tally' | 'tally-live') {
  const COLS = 11
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500)
    const vals: unknown[] = [companyId, importId, source]
    const tuples = part.map((r, k) => {
      vals.push(r.date, r.voucherNo, r.partyId, r.sku, r.qty, r.unit, r.rate, r.discount, r.amount, r.partyName, r.itemName)
      const at = 4 + k * COLS
      return '($1,$2,$3,' + Array.from({ length: COLS }, (_, j) => '$' + String(at + j)).join(',') + ')'
    })
    await tx.query(`INSERT INTO sales_history (company_id, import_id, source, doc_date, voucher_no, party_id, sku, qty, unit, rate, discount_pct, amount, party_name, item_name) VALUES ${tuples.join(',')}`, vals)
  }
}

/**
 * Work out everything an import would do, without changing anything: which masters are new and which already
 * exist (matched by name), where each godown's stock goes, unit mapping, and the opening totals. Problems that
 * would stop the import are in `errors`; things left out are in `warnings`.
 */
export async function plan(tx: Tx, p: Principal, t: TallyFile, b: ImportInT) {
  const errors: string[] = [], warnings: string[] = []
  const date = b.date ?? today(), mastersOnly = b.bring === 'masters'
  // Balances come in once per Tally company: a corrected export is another file, and would post every balance a second time.
  const before = (await tx.query<{ at: string; tally: string | null }>(
    `SELECT to_char(created_at AT TIME ZONE 'Asia/Dubai','DD Mon YYYY') AS at, summary->>'tallyCompany' AS tally FROM data_import
      WHERE company_id=$1 AND source='tally' AND COALESCE(summary->>'bring','all')='all' ORDER BY created_at DESC`, [p.companyId])).rows.find(r => lc(r.tally ?? '') === lc(t.company))
  const balancesIn = before?.at ?? null
  if (!mastersOnly && balancesIn) errors.push(`The balances of ${t.company || 'this Tally company'} were already brought in on ${balancesIn}. Choose Masters only to add what is new without posting the balances twice.`)
  const closed = (await tx.query<{ d: string | null }>(`SELECT to_char(books_closed_through,'YYYY-MM-DD') AS d FROM company WHERE id=$1`, [p.companyId])).rows[0]?.d ?? null
  if (!mastersOnly && closed && date <= closed) errors.push(`The books are closed up to ${closed}. Choose a later start date.`)
  if (date > today()) errors.push('The start date cannot be in the future.')
  const whs = (await tx.query<{ id: string; code: string; name: string; branch_id: string; active: boolean }>('SELECT id, code, name, branch_id, active FROM warehouse WHERE company_id=$1 ORDER BY id', [p.companyId])).rows.filter(w => w.active)
  const findWh = (id?: string) => id ? whs.find(w => w.id === id || lc(w.code) === lc(id)) : undefined
  if (b.defaultWh && !findWh(b.defaultWh)) errors.push(`Warehouse ${b.defaultWh} does not exist.`)
  // Godowns: as mapped, else the same name or code, else a warehouse sharing the first word (Sharjah Store → Sharjah Branch Warehouse), else the default.
  const godowns = t.godowns.map(g => {
    const mapped = findWh(b.godownMap[g])
    if (b.godownMap[g] && !mapped) errors.push(`Godown ${g}: warehouse ${b.godownMap[g]} does not exist.`)
    const w1 = lc(g).split(/\s+/)[0] ?? ''
    const guess = mapped ?? whs.find(w => lc(w.name) === lc(g) || lc(w.code) === lc(g))
      ?? (w1 && !['main', 'primary', 'default'].includes(w1) ? whs.find(w => lc(w.name).split(/\s+/).includes(w1)) : undefined) ?? findWh(b.defaultWh)
    return { godown: g, wh: guess?.id ?? null, how: mapped ? 'chosen' : guess && guess.id !== findWh(b.defaultWh)?.id ? 'matched' : guess ? 'default' : 'none' }
  })
  const whOf = new Map(godowns.map(g => [g.godown, g.wh]))
  for (const g of godowns) if (!g.wh && !mastersOnly && t.items.some(i => i.lots.some(l => l.godown === g.godown))) errors.push(`Godown ${g.godown} has stock: choose the warehouse it goes to.`)
  for (const g of godowns) {
    const w = whs.find(x => x.id === g.wh)
    if (!mastersOnly && w && !canBranch(p, w.branch_id)) errors.push(`You cannot post stock to ${w.name}.`)
  }
  // Units.
  const uoms = new Map((await tx.query<{ code: string; decimals: number }>('SELECT code, decimals FROM uom WHERE company_id=$1', [p.companyId])).rows.map(u => [u.code, u.decimals]))
  const units = t.units.map(u => {
    const uom = (TALLY_UNITS[lc(u.name)] ?? u.name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)) || 'PCS'
    return { tally: u.name, uom, create: !uoms.has(uom), decimals: u.decimals }
  })
  const uomOf = new Map(units.map(u => [u.tally, u.uom]))
  const now = new Map(uoms)
  for (const u of units) now.set(u.uom, Math.max(now.get(u.uom) ?? 0, u.decimals))
  // a unit here that allows fewer decimals than its Tally stock uses (12.5 of a whole-number unit) takes the decimals it needs
  const widen = mastersOnly ? [] : [...new Set(units.filter(u => !u.create && t.items.some(i => i.unit === u.tally && i.lots.some(l => !Number.isInteger(Math.round(l.qty * 1e4) / 1e4 * 10 ** (uoms.get(u.uom) ?? 0))))).map(u => u.uom))]
  for (const u of widen) warnings.push(`Unit ${u}: Tally has part quantities, so it will allow ${now.get(u)} decimal(s) here.`)
  // Accounts and parties.
  const accounts = (await tx.query<{ code: string; name: string; type: string; purpose: string | null; active: boolean }>('SELECT code, name, type, purpose, active FROM account WHERE company_id=$1', [p.companyId])).rows
  const accByName = new Map(accounts.map(a => [lc(a.name), a]))
  const byPurpose = (x: string) => accounts.find(a => a.purpose === x)
  const parties = (await tx.query<{ id: string; kind: string; name: string }>('SELECT id, kind, name FROM party WHERE company_id=$1', [p.companyId])).rows
  // open documents already entered here by hand or by an earlier import are not posted again
  const openRefs = new Set((await tx.query<{ k: string }>(
    `SELECT 'customer|' || customer_id || '|' || lower(customer_ref) AS k FROM sales_invoice WHERE company_id=$1 AND opening
     UNION SELECT 'supplier|' || supplier_id || '|' || lower(supplier_invoice_no) FROM purchase_bill WHERE company_id=$1 AND opening`, [p.companyId])).rows.map(r => r.k))
  const ownGroups = new Map((await tx.query<{ id: string; name: string; type: string }>('SELECT id, name, type FROM account_group WHERE company_id=$1', [p.companyId])).rows.map(g => [lc(g.name), g]))
  const tallyGroup = new Map(t.groups.map(g => [lc(g.name), g]))
  const newGroups: { name: string; parent: string; type: string }[] = []
  /** The group a ledger goes under here: one of our main groups (its id), or a group of the company's own (its name, made if new). */
  const groupFor = (name: string, root: string, depth = 0): string => {
    const g = tallyGroup.get(lc(name)), type = TALLY_ROOTS[root]!.type, top = GROUP_OF[root] ?? ''
    if (!g || depth > 25) return top
    const here = ownGroups.get(lc(name))
    if (here) return here.type === type ? here.name : top
    if (accByName.has(lc(name)) || t.ledgers.some(l => lc(l.name) === lc(name))) return top // a group and an account cannot share a name
    const made = newGroups.find(x => lc(x.name) === lc(name))
    if (made) return made.name
    const parent = groupFor(g.parent, root, depth + 1)
    newGroups.push({ name: g.name, parent, type })
    return g.name
  }
  const newAccounts: { name: string; type: string; bank: boolean; group: string; under: string }[] = []
  const balances: { account: string; name: string; debit: string; credit: string }[] = []
  const customers: { name: string; existing: string | null; ledger: typeof t.ledgers[number]; bills: { ref: string; date: string; amount: string; dueDays: number }[]; advance: string }[] = []
  const suppliers: typeof customers = []
  let redated = false
  for (const l of t.ledgers) {
    const root = TALLY_ROOTS[l.root]
    if (root?.party) {
      const cust = root.party === 'customer', sign = cust ? -1 : 1 // a customer's debit (owes us) is negative in Tally
      const existing = parties.find(x => x.kind === root.party && lc(x.name) === lc(l.name))?.id ?? null
      const raw = mastersOnly ? [] : l.bills.length ? l.bills : l.opening ? [{ ref: '', date: '', amount: l.opening, days: undefined }] : []
      if (l.onAccount && !mastersOnly) warnings.push(`${l.name}: its bills do not add up to its balance. The other AED ${said(Math.abs(l.onAccount))} comes in as ${sign * l.onAccount > 0 ? 'one open amount, On account' : 'an advance'}.`)
      const used = new Map<string, number>()
      const bills = raw.filter(x => sign * x.amount > 0).map(x => ({ ref: x.ref || 'Opening balance', date: x.date && x.date <= date ? x.date : date, amount: S(sign * x.amount), dueDays: x.days ?? l.creditDays ?? 0 }))
        // one reference twice for the same party: the second says which it is
        .map(x => { const n = (used.get(lc(x.ref)) ?? 0) + 1; used.set(lc(x.ref), n); return n > 1 ? { ...x, ref: `${x.ref} (${n})` } : x })
        .filter(x => {
          const dup = existing && openRefs.has(`${root.party}|${existing}|${lc(cust ? x.ref : `${x.ref} (opening)`)}`)
          if (dup) warnings.push(`${l.name}: ${x.ref} is already an opening ${cust ? 'invoice' : 'bill'} here, so it is left out.`)
          return !dup
        })
      const early = closed ? bills.find(x => x.date <= closed) : undefined
      if (early) { redated = true; for (const x of bills) if (x.date <= closed!) x.date = date }
      const advance = dsum(raw.filter(x => sign * x.amount < 0).map(x => -sign * x.amount))
      ;(cust ? customers : suppliers).push({ name: l.name, existing, ledger: l, bills, advance: S(advance) })
      continue
    }
    const name = lc(l.name)
    if (root?.skip) { warnings.push(`${l.name}: stock comes from the stock items, not this ledger.`); continue }
    const match = name === 'profit & loss a/c' ? byPurpose('retained') : name === 'cash' ? byPurpose('cash') : accByName.get(name)
    const taken = !!match?.purpose && DOC_ONLY.has(match.purpose), known = taken ? accByName.get(`${name} (tally)`) : match
    const label = taken ? `${l.name} (Tally)` : l.name
    if (taken && root) warnings.push(`${l.name}: PROfixs keeps an account of this name from your documents, so the Tally ledger comes in as ${label}.`)
    if (known && !known.active && l.opening && !mastersOnly) errors.push(`${known.code} ${known.name} is inactive. Make it active in the Chart of Accounts first.`)
    if (!root && !known) { warnings.push(`${l.name}: group "${l.parent}" is not a Tally group we know; left out.`); continue }
    if (!known) newAccounts.push({ name: label, type: root!.type, bank: !!root!.bank, group: l.parent || l.root, under: groupFor(l.parent, l.root) })
    if (l.opening && !mastersOnly) balances.push({ account: known?.code ?? '', name: known?.name ?? label, debit: l.opening < 0 ? S(-l.opening) : '0.00', credit: l.opening > 0 ? S(l.opening) : '0.00' })
  }
  if (redated) warnings.push(`The books are closed up to ${closed}, so open bills dated before that come in dated ${date}.`)
  // Items.
  const items = (await tx.query<{ sku: string; name: string; old_code: string | null; uom: string; kind: string; active: boolean; batch_tracked: boolean; has_expiry: boolean }>('SELECT sku, name, old_code, uom, kind, active, batch_tracked, has_expiry FROM item WHERE company_id=$1', [p.companyId])).rows
  const turned = new Set((await tx.query<{ k: string }>(`SELECT first || '|' || second AS k FROM uom_compound WHERE company_id=$1`, [p.companyId])).rows.map(r => r.k))
  const oldCodes = new Set(items.filter(i => i.old_code).map(i => lc(i.old_code!)))
  const plannedItems = t.items.map(it => {
    const here = items.find(x => lc(x.name) === lc(it.name)), existing = here?.sku ?? null
    const qty = dsum(it.lots.map(l => l.qty)).toNumber(), val = dsum(it.lots.map(l => l.value)).toNumber()
    const oldCode = !existing && it.alias && !oldCodes.has(lc(it.alias)) ? it.alias : null
    if (it.alias && !oldCode && !existing) warnings.push(`${it.name}: old code ${it.alias} is already used by another item; left blank.`)
    if (oldCode) oldCodes.add(lc(oldCode))
    const uom = uomOf.get(it.unit) ?? 'PCS'
    // an item already here keeps its own settings, so its stock comes in the way it is kept here
    const batchTracked = here ? here.batch_tracked : it.batchwise, allDated = it.lots.length > 0 && it.lots.every(l => l.expiry)
    const hasExpiry = here ? here.has_expiry : it.batchwise && allDated
    const lots = mastersOnly ? [] : it.lots.map(l => ({ godown: l.godown, wh: whOf.get(l.godown) ?? null, batch: batchTracked ? (l.batch || 'PRIMARY').toUpperCase() : '', qty: l.qty, value: l.value, expiry: l.expiry, mfg: l.mfg }))
    if (here && lots.length) {
      if (here.kind !== 'stock') errors.push(`${it.name} is not a stock item here, but Tally has stock of it.`)
      else if (here.uom !== uom) errors.push(`${it.name} is counted in ${here.uom} here and in ${it.unit} in Tally. Make the units the same first, or choose Masters only.`)
      else if (here.has_expiry && !allDated) errors.push(`${it.name} needs an expiry date for every batch, and Tally has some without one.`)
      else warnings.push(`${it.name} already exists here: its Tally opening stock is added to it.`)
      if (!here.active) errors.push(`${it.name} is inactive here. Make it active first.`)
    }
    // a batch has one expiry date, wherever it is kept
    const dates = new Map<string, { expiry: string; mfg: string }>()
    for (const l of lots) if (l.batch) { const d = dates.get(l.batch); if (!d) dates.set(l.batch, { expiry: l.expiry, mfg: l.mfg }); else { l.expiry = d.expiry; l.mfg = d.mfg } }
    if (lots.some(l => !l.value)) warnings.push(`${it.name}: Tally has stock of it with no value, so it comes in at no cost.`)
    if (!here && it.batchwise && !hasExpiry && it.lots.some(l => l.expiry)) warnings.push(`${it.name}: some batches have no expiry date in Tally, so expiry is not required on this item.`)
    if (!mastersOnly) for (const l of it.negative) warnings.push(`${it.name}: Tally shows ${l.qty} ${it.unit} (below zero) in ${l.godown}. Stock cannot start below zero, so this is left out: correct it in Tally, or count it after you start.`)
    // other units of a new item: never a piece that "holds" cartons, and each unit once
    const seen = new Set([uom]), packs: { uom: string; factor: number }[] = []
    if (!here) for (const k of it.packs) {
      const pu = uomOf.get(k.unit) ?? 'PCS'
      if (seen.has(pu)) continue
      seen.add(pu)
      if (!(k.factor > 0) || wrongWayRound(pu, uom) || turned.has(`${uom}|${pu}`)) { warnings.push(`${it.name}: its other unit ${k.unit} is smaller than ${it.unit}, so it is left out. Add it on the item if you need it.`); continue }
      packs.push({ uom: pu, factor: k.factor })
    }
    return { name: it.name, existing, oldCode, uom, packs, category: it.category, group: it.group && it.group !== it.category ? it.group : '', hsCode: it.hs,
      batchTracked, hasExpiry, cost: S(it.cost || (qty ? val / qty : 0)), price: S(it.price), lots }
  })
  // What the books will hold: the value of an item in a warehouse is its quantity at a unit cost of 4 decimals.
  const held = new Map<string, { qty: Decimal; value: Decimal }>()
  for (const i of plannedItems) for (const l of i.lots) {
    const k = `${l.wh}|${lc(i.name)}`, h = held.get(k) ?? { qty: D(0), value: D(0) }
    held.set(k, { qty: h.qty.plus(l.qty), value: h.value.plus(l.value) })
  }
  const stockRounding = dsum([...held.values()].map(h => r2(h.qty.mul(r4(h.value.div(h.qty)))).minus(h.value).toFixed(2)))
  const needBranch = customers.some(c => c.bills.length || D(c.advance).gt(0)) || suppliers.some(s => s.bills.length || D(s.advance).gt(0)) || balances.length > 0
  const branch = b.branchId ?? (whs.length && new Set(whs.map(w => w.branch_id)).size === 1 ? whs[0]!.branch_id : undefined)
  if (needBranch && !branch) errors.push('Choose the branch for the opening balances.')
  if (branch && !whs.some(w => w.branch_id === branch)) errors.push(`Branch ${branch} has no active warehouse.`)
  if (branch && !canBranch(p, branch)) errors.push(`You cannot post to branch ${branch}.`)
  // Totals: what the books will show, and the difference Tally's own opening trial balance carries.
  const stockValue = dsum(plannedItems.flatMap(i => i.lots.map(l => l.value)))
  const receivables = dsum(customers.flatMap(c => c.bills.map(x => x.amount)))
  const payables = dsum(suppliers.flatMap(c => c.bills.map(x => x.amount)))
  const advancesIn = dsum(customers.map(c => c.advance)), advancesOut = dsum(suppliers.map(c => c.advance))
  const dr = dsum(balances.map(x => x.debit)), cr = dsum(balances.map(x => x.credit))
  const difference = r2(stockValue.plus(receivables).plus(advancesOut).plus(dr).minus(payables).minus(advancesIn).minus(cr)).toFixed(2)
  if (!D(difference).isZero()) warnings.push(`Tally's own debits and credits differ by AED ${said(Math.abs(Number(difference)))}. The difference stays in Opening Balance Equity. If you exported closing balances during the year, it is usually the change in stock since the year began.`)
  if (!stockRounding.isZero()) warnings.push(`Unit costs are kept to 4 decimals, so the stock value comes in AED ${said(stockRounding.abs().toNumber())} ${stockRounding.gt(0) ? 'higher' : 'lower'} than in Tally.`)
  return {
    tallyCompany: t.company, date, bring: b.bring, balancesIn, branchId: branch ?? null, godowns, units, widen: widen.map(u => ({ uom: u, decimals: now.get(u)! })), newGroups, newAccounts, balances, customers, suppliers, items: plannedItems, errors, warnings,
    batchTrackingNeeded: plannedItems.some(i => i.batchTracked && i.lots.length),
    totals: { stockValue: S(stockValue), receivables: S(receivables), payables: S(payables), customerAdvances: S(advancesIn), supplierAdvances: S(advancesOut), ledgerDebits: S(dr), ledgerCredits: S(cr), difference },
    counts: { newCustomers: customers.filter(c => !c.existing).length, newSuppliers: suppliers.filter(c => !c.existing).length, newAccounts: newAccounts.length,
      newItems: plannedItems.filter(i => !i.existing).length, stockLots: plannedItems.reduce((s, i) => s + i.lots.length, 0),
      openingInvoices: customers.reduce((s, c) => s + c.bills.length, 0), openingBills: suppliers.reduce((s, c) => s + c.bills.length, 0), vouchersIgnored: t.vouchers },
  }
}
type Plan = Awaited<ReturnType<typeof plan>>

/** Post the plan in one transaction: if any step fails, nothing is kept. */
export async function execute(tx: Tx, p: Principal, pl: Plan, hash: string, ip?: string) {
  const importId = randomUUID()
  try {
    await tx.query('INSERT INTO data_import (company_id, id, source, file_sha256, summary, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [p.companyId, importId, 'tally', hash, JSON.stringify({ tallyCompany: pl.tallyCompany, bring: pl.bring, counts: pl.counts, totals: pl.totals }), p.userId])
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict('This Tally file has already been imported.')
    throw e
  }
  const date = pl.date
  if (pl.batchTrackingNeeded) await tx.query('UPDATE company SET batch_tracking=true WHERE id=$1', [p.companyId])
  for (const u of pl.units.filter(x => x.create))
    await tx.query('INSERT INTO uom (company_id, code, name, decimals) VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, code) DO UPDATE SET decimals=GREATEST(uom.decimals, EXCLUDED.decimals)', [p.companyId, u.uom, u.tally, u.decimals])
  for (const u of pl.widen) await tx.query('UPDATE uom SET decimals=$3 WHERE company_id=$1 AND code=$2', [p.companyId, u.uom, u.decimals])
  // Ledger groups of the company's own, parents first.
  const groupId = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM account_group WHERE company_id=$1', [p.companyId])).rows.map(g => [lc(g.name), g.id]))
  const idOf = (g: string) => groupId.get(lc(g)) ?? (g || null)
  for (const g of pl.newGroups) {
    const id = `grp-${randomUUID().slice(0, 8)}`
    await tx.query('INSERT INTO account_group (company_id, id, name, parent_id, type) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, g.name, idOf(g.parent), g.type])
    groupId.set(lc(g.name), id)
  }
  // Accounts: the next free code in each type's range.
  const codes = new Set((await tx.query<{ code: string }>('SELECT code FROM account WHERE company_id=$1', [p.companyId])).rows.map(r => r.code))
  const accCode = new Map<string, string>()
  for (const a of pl.newAccounts) {
    let n = ACCOUNT_BASE[a.type as keyof typeof ACCOUNT_BASE]
    while (codes.has(String(n))) n++
    codes.add(String(n)); accCode.set(lc(a.name), String(n))
    await tx.query('INSERT INTO account (company_id, code, name, type, bank, group_id) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, String(n), a.name, a.type, a.bank, idOf(a.under)])
  }
  // Customers and suppliers.
  const partyId = new Map<string, string>()
  for (const [kind, list] of [['customer', pl.customers], ['supplier', pl.suppliers]] as const) {
    for (const c of list) {
      if (c.existing) { partyId.set(`${kind}:${lc(c.name)}`, c.existing); continue }
      const l = c.ledger
      const city = l.state.trim()
      if (city) await ensureListValue(tx, p.companyId, 'city', city, city, 'AE')
      const id = randomUUID()
      const code = await nextCode(tx, p.companyId, kind.toUpperCase(), kind === 'customer' ? 'C' : 'S')
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, address, address2, city, trn, credit_days, credit_limit, stage, currency)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,(SELECT base_currency FROM company WHERE id=$1))`,
        [p.companyId, id, kind, code, c.name, l.contact, l.phone, l.email, l.address[0] ?? '', l.address.slice(1).join(', '), city,
          l.trn || null, Math.min(l.creditDays ?? 0, 365), kind === 'customer' ? (l.creditLimit ?? 0).toFixed(2) : '0', kind === 'customer' ? 'Customer' : null])
      partyId.set(`${kind}:${lc(c.name)}`, id)
    }
  }
  // Items: generated item code; the Tally alias or part number is kept as the old code.
  const skuOf = new Map<string, string>(), filed = new Map<string, string | null>()
  for (const it of pl.items) {
    if (it.existing) { skuOf.set(it.name, it.existing); continue }
    if (it.category) await ensureListValue(tx, p.companyId, 'item_category', it.category, it.category)
    if (it.group) await ensureListValue(tx, p.companyId, 'item_group', it.group, it.group, it.category || null)
    let sku = ''
    while (!sku) {
      const c = await nextCode(tx, p.companyId, 'ITEM', 'ITM', 5)
      if (!(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, c])).rowCount) sku = c
    }
    await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, item_group, std_cost, sale_price, hs_code, old_code, batch_tracked, has_expiry, tax_code)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'SR')`,
      [p.companyId, sku, it.name, it.uom, it.category, it.group, it.cost, it.price, it.hsCode || null, it.oldCode, it.batchTracked, it.hasExpiry])
    // filed in the category tree, as an item saved on its form is
    const shelf = `${it.category}|${it.group}`
    if (!filed.has(shelf)) filed.set(shelf, await nodeFor(tx, p.companyId, it.category, it.group))
    if (filed.get(shelf)) await tx.query('UPDATE item SET cat_id=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, sku, filed.get(shelf)])
    for (const k of it.packs) await tx.query('INSERT INTO item_unit (company_id, sku, uom, factor) VALUES ($1,$2,$3,$4)', [p.companyId, sku, k.uom, k.factor.toFixed(6)])
    skuOf.set(it.name, sku)
  }
  // Opening stock: one opening document per warehouse.
  const byWh = new Map<string, { sku: string; qty: Decimal; value: Decimal; batches: { batchNo: string; qty: Decimal; expiryDate: string | null; mfgDate: string | null }[] }[]>()
  for (const it of pl.items) for (const l of it.lots) {
    const rows = byWh.get(l.wh!) ?? []
    let row = rows.find(r => r.sku === skuOf.get(it.name))
    if (!row) { row = { sku: skuOf.get(it.name)!, qty: D(0), value: D(0), batches: [] }; rows.push(row) }
    row.qty = row.qty.plus(l.qty); row.value = row.value.plus(l.value)
    if (l.batch) {
      const bx = row.batches.find(x => x.batchNo === l.batch)
      if (bx) bx.qty = bx.qty.plus(l.qty); else row.batches.push({ batchNo: l.batch, qty: D(l.qty), expiryDate: l.expiry || null, mfgDate: l.mfg || null })
    }
    byWh.set(l.wh!, rows)
  }
  let stockDocs = 0
  for (const [wh, rows] of [...byWh.entries()].sort()) {
    const w = (await tx.query<{ branch_id: string; name: string }>('SELECT branch_id, name FROM warehouse WHERE company_id=$1 AND id=$2', [p.companyId, wh])).rows[0]!
    const id = randomUUID()
    const docNo = await nextDocNo(tx, p.companyId, 'OPN', date)
    await tx.query(`INSERT INTO stock_adjustment (company_id, id, doc_no, doc_date, wh, reason, notes, posted_by) VALUES ($1,$2,$3,$4,$5,'opening','Opening stock imported from Tally',$6)`, [p.companyId, id, docNo, date, wh, p.userId])
    let total = D(0), n = 0
    const came: { sku: string; value: Decimal }[] = []
    for (const r of rows.sort((a, b) => a.sku < b.sku ? -1 : 1)) {
      const unit = r.qty.gt(0) ? r4(r.value.div(r.qty)) : D(0)
      const res = await stockIn(tx, { companyId: p.companyId, userId: p.userId, date, docType: 'OPN', docId: id, docNo }, { sku: r.sku, wh, qty: r.qty, unitCost: unit, kind: 'opening', newStock: true, batches: r.batches.length ? r.batches : undefined })
      await tx.query('INSERT INTO stock_adjustment_line (company_id, adjustment_id, line_no, sku, qty, unit_cost) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, r.sku, r.qty.toFixed(4), unit.toFixed(4)])
      total = total.plus(res.value)
      came.push({ sku: r.sku, value: res.value })
    }
    const led = await itemPosting(tx, p.companyId, came.map(x => x.sku))
    await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: w.branch_id, sourceType: 'stock_adjustment', sourceId: id,
      narration: `Opening stock ${docNo} at ${w.name}, imported from Tally`, lines: [...led.split('inventory', 'debit', came), { purpose: 'opening', credit: total }] })
    stockDocs++
  }
  // Open bills: an opening invoice or bill per bill, so receipts and payments settle them as usual.
  const branchId = pl.branchId
  const wh = branchId ? (await tx.query<{ id: string }>('SELECT id FROM warehouse WHERE company_id=$1 AND branch_id=$2 AND active ORDER BY id LIMIT 1', [p.companyId, branchId])).rows[0]?.id : undefined
  const addDays = (d0: string, n: number) => { const d = new Date(d0 + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  for (const c of pl.customers) {
    const pid = partyId.get(`customer:${lc(c.name)}`)!
    for (const bill of c.bills) {
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'OBI', bill.date, 'OB-INV')
      await tx.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, wh, branch_id, customer_ref, subtotal, vat, total, posted_by, opening)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$10,$11,true)`, [p.companyId, id, docNo, bill.date, addDays(bill.date, bill.dueDays), pid, wh, branchId, bill.ref, bill.amount, p.userId])
      await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: bill.date, branchId: branchId!, sourceType: 'sales_invoice', sourceId: id,
        narration: `Opening invoice ${bill.ref} for ${c.name}, imported from Tally`, lines: [{ purpose: 'ar', debit: D(bill.amount), partyId: pid }, { purpose: 'opening', credit: D(bill.amount) }] })
    }
    if (D(c.advance).gt(0)) await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: branchId!, sourceType: 'opening_balance', sourceId: pid,
      narration: `Opening advance from ${c.name}, imported from Tally`, lines: [{ purpose: 'opening', debit: D(c.advance) }, { purpose: 'customer_advance', credit: D(c.advance), partyId: pid }] })
  }
  for (const s of pl.suppliers) {
    const pid = partyId.get(`supplier:${lc(s.name)}`)!
    for (const bill of s.bills) {
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'OBB', bill.date, 'OB-BILL')
      await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, branch_id, subtotal, vat, total, notes, posted_by, opening)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$9,'Opening bill imported from Tally',$10,true)`,
        [p.companyId, id, docNo, bill.date, addDays(bill.date, bill.dueDays), pid, `${bill.ref} (opening)`, branchId, bill.amount, p.userId])
      await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: bill.date, branchId: branchId!, sourceType: 'purchase_bill', sourceId: id,
        narration: `Opening bill ${bill.ref} from ${s.name}, imported from Tally`, lines: [{ purpose: 'opening', debit: D(bill.amount) }, { purpose: 'ap', credit: D(bill.amount), partyId: pid }] })
    }
    if (D(s.advance).gt(0)) await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: branchId!, sourceType: 'opening_balance', sourceId: pid,
      narration: `Opening advance to ${s.name}, imported from Tally`, lines: [{ purpose: 'supplier_advance', debit: D(s.advance), partyId: pid }, { purpose: 'opening', credit: D(s.advance) }] })
  }
  // Ledger opening balances against Opening Balance Equity.
  if (pl.balances.length) {
    const lines: PostLine[] = []
    let net = D(0)
    for (const x of pl.balances) {
      const code = x.account || accCode.get(lc(x.name))!
      lines.push({ account: code, debit: D(x.debit), credit: D(x.credit), narration: x.name })
      net = net.plus(x.debit).minus(x.credit)
    }
    if (net.gt(0)) lines.push({ purpose: 'opening', credit: net }); if (net.lt(0)) lines.push({ purpose: 'opening', debit: net.neg() })
    await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: branchId!, sourceType: 'opening_balance', sourceId: importId, narration: 'Opening ledger balances imported from Tally', lines })
  }
  await audit(tx, p, 'import', 'tally', importId, null, { tallyCompany: pl.tallyCompany, counts: pl.counts, totals: pl.totals }, ip)
  return { importId, stockDocuments: stockDocs }
}

/**
 * Moving from Tally. Preview reads the file and says what would be created and posted, with problems to fix,
 * changing nothing. Import posts it all in one transaction, once per file. Owner (settings) only.
 */
export async function importRoutes(app: FastifyInstance) {
  const db = app.db
  const read = (xml: string) => { try { return readTally(xml) } catch (e) { throw badRequest((e as Error).message) } }
  app.post('/import/tally/preview', { bodyLimit: 32 * 1024 * 1024 }, async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can import data.')
    const b = ImportIn.parse(req.body)
    const t = read(b.xml)
    return withCompany(db, p.companyId, async tx => {
      const pl = await plan(tx, p, t, b)
      const done = (await tx.query('SELECT created_at FROM data_import WHERE company_id=$1 AND file_sha256=$2', [p.companyId, fileHash(b)])).rows[0]
      if (done) pl.errors = ['This Tally file has already been imported.', ...pl.errors.filter(e => !e.includes('were already brought in on'))]
      return { ...pl, customers: pl.customers.map(({ ledger: _l, ...c }) => c), suppliers: pl.suppliers.map(({ ledger: _l, ...c }) => c) }
    })
  })
  app.post('/import/tally', { bodyLimit: 32 * 1024 * 1024 }, async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can import data.')
    const b = ImportIn.parse(req.body)
    const t = read(b.xml)
    return withCompany(db, p.companyId, async tx => {
      if ((await tx.query('SELECT 1 FROM data_import WHERE company_id=$1 AND file_sha256=$2', [p.companyId, fileHash(b)])).rowCount) throw conflict('This Tally file has already been imported.')
      const pl = await plan(tx, p, t, b)
      if (pl.errors.length) throw badRequest(`Fix these before importing: ${pl.errors.join(' ')}`)
      const r = await execute(tx, p, pl, fileHash(b), req.ip)
      return { ...r, counts: pl.counts, totals: pl.totals, warnings: pl.warnings }
    })
  })
  /*
   * 21 Dec (stationery checklist 10.5, 10.6): past sales from a Tally Day Book export, kept as read-only history for
   * Customer Last Rates and price history. Customers and items are matched by name (an item also by its old code, the
   * Tally alias); a line whose customer or item is not in PROfixs is left out and listed. Nothing is posted.
   */
  const readSales = (xml: string) => { try { return readTallySales(xml) } catch (e) { throw badRequest((e as Error).message) } }
  const SalesIn = z.object({ xml: z.string().min(20).max(30_000_000) })
  app.post('/import/tally-sales/preview', { bodyLimit: 32 * 1024 * 1024 }, async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can import data.')
    const b = SalesIn.parse(req.body)
    const t = readSales(b.xml)
    return withCompany(db, p.companyId, async tx => {
      const pl = await planSales(tx, p, t)
      const done = (await tx.query('SELECT created_at FROM data_import WHERE company_id=$1 AND file_sha256=$2', [p.companyId, createHash('sha256').update(b.xml).digest('hex')])).rows[0]
      if (done) pl.errors.push('This Tally file has already been imported.')
      const { rows: _rows, ...view } = pl
      return view
    })
  })
  app.post('/import/tally-sales', { bodyLimit: 32 * 1024 * 1024 }, async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can import data.')
    const b = SalesIn.parse(req.body)
    const t = readSales(b.xml)
    return withCompany(db, p.companyId, async tx => {
      const pl = await planSales(tx, p, t)
      if (pl.errors.length) throw badRequest(`Fix these before importing: ${pl.errors.join(' ')}`)
      const importId = randomUUID()
      try {
        await tx.query('INSERT INTO data_import (company_id, id, source, file_sha256, summary, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
          [p.companyId, importId, 'tally-sales', createHash('sha256').update(b.xml).digest('hex'), JSON.stringify({ tallyCompany: pl.tallyCompany, counts: pl.counts, from: pl.from, to: pl.to }), p.userId])
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw conflict('This Tally file has already been imported.')
        throw e
      }
      await keepSales(tx, p.companyId, importId, pl.rows, 'tally')
      await audit(tx, p, 'import', 'tally_sales', importId, null, { tallyCompany: pl.tallyCompany, counts: pl.counts, from: pl.from, to: pl.to }, req.ip)
      return { importId, counts: pl.counts, from: pl.from, to: pl.to, warnings: pl.warnings }
    })
  })

  // the imported history, for Customer Last Rates and the order line's last rate (sales or finance viewers)
  app.get('/sales-history', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see sales.')
    const q = z.object({ customerId: z.string().max(60).optional(), sku: z.string().max(60).optional() }).parse(req.query ?? {})
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT h.id::text AS id, to_char(h.doc_date,'YYYY-MM-DD') AS date, h.voucher_no AS "voucherNo", h.party_id AS "customerId", h.sku, h.qty::text AS qty, h.unit, h.rate::text AS rate, h.discount_pct::text AS discount, h.amount::text AS amount
         FROM sales_history h WHERE h.company_id=$1 AND ($2::text IS NULL OR h.party_id=$2) AND ($3::text IS NULL OR h.sku=$3)
        ORDER BY h.doc_date DESC, h.id DESC LIMIT 20000`, [p.companyId, q.customerId ?? null, q.sku ?? null])).rows)
  })

}
