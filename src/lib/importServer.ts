/* Data Import on the server build (BRD v1.2 evaluation, 12 Dec: Excel and CSV import refused with "This step is not
   connected to the server yet"). The rows are checked and mapped exactly as in the demo (dataimport.ts, run here on a
   copy of the books), then each record is saved through the same server calls the screens use: items with their
   opening stock, customers and suppliers with their opening invoices and bills, ledger accounts and opening ledger
   balances, and employees. Records are saved one by one; a row the server refuses is reported with the server's reason and the
   others still go in. Importing the same file again updates what is there by SKU, code or name, so nothing doubles. */
import type { Data, Employee, Item, Party } from './types'
import { applyRows, familyPlans, type CheckedRow, type ImportKind, type ImportOptions, type ImportRecord, type MissingValue } from './dataimport'
import { sharedSpec, valuesOf, type FamilyHere, type FamilyPlan } from './itemImport'
import { catNodes, specValue } from './catalogue'
import { accountOnServer, catAttrNewOnServer, catNewOnServer, createEmployeeOnServer, createFamilyOnServer, extendFamilyOnServer, listValueOnServer, templateOnServer, templatesOnServer, employeeOnServer, employeesOnServer, openingBalancesOnServer, openingStockOnServer, saveItemOnServer, savePartyOnServer, unitOnServer, unitUpdateOnServer, updateEmployeeOnServer, type SEmployee, type SEmployeeIn } from './server'
import { simpleUnits } from './units'
import { allGroups } from './coa'

export interface ServerImportResult { created: number; updated: number; skipped: number; failed: { line: number; label: string; message: string }[]; posted: string[] }

const msg = (e: unknown) => (e as Error)?.message ?? String(e)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const num = (s: string | null | undefined) => Number(s ?? 0)
const asEmployee = (e: SEmployee): Employee => ({
  id: e.id, no: e.empNo, name: e.name, nationality: e.nationality, department: e.department, designation: e.designation, branchId: e.branchId, joinDate: e.joinDate, status: e.status, email: e.email, phone: e.phone,
  basic: num(e.basic), housing: num(e.housing), transport: num(e.transport), other: num(e.other), ...(e.eidNo ? { eidNo: e.eidNo } : {}), visaExpiry: e.visaExpiry ?? '', eidExpiry: e.eidExpiry ?? '', passportExpiry: e.passportExpiry ?? '',
  laborCardNo: e.laborCardNo, bank: e.bankName, iban: e.iban, routingCode: e.routingCode, leaveBalance: num(e.leaveBalance), advance: num(e.advance),
})
/** The people already here, to check an employee file against (the screens' own copy of the books does not carry them). */
export const employeesForImport = async () => (await employeesOnServer('all')).rows.map(asEmployee)
/** An employee as the file leaves them, as the HR form would send it. `cur`: what the file has no column for is kept. */
const employeeBody = (e: Employee, cur?: SEmployee): SEmployeeIn => {
  const iban = e.iban.replace(/\s/g, '')
  return {
    name: e.name, nationality: e.nationality === 'Not stated' ? '' : e.nationality, department: e.department, designation: e.designation, branchId: e.branchId, joinDate: e.joinDate, email: e.email, phone: e.phone,
    basic: String(e.basic), housing: String(e.housing), transport: String(e.transport), other: String(e.other), visaType: cur?.visaType || 'Employment', visaExpiry: e.visaExpiry || null, eidNo: e.eidNo ?? '', eidExpiry: e.eidExpiry || null,
    passportNo: cur?.passportNo ?? '', passportExpiry: e.passportExpiry || null, laborCardNo: e.laborCardNo, payMethod: cur && (cur.payMethod !== 'cash' || !iban) ? cur.payMethod : iban ? 'bank' : 'cash',
    bankName: e.bank, iban, routingCode: e.routingCode, leaveBalance: e.leaveBalance, userId: cur?.userId ?? null,
    // a file without the dates still comes in; Visas & Documents and the alerts ask for them until they are filled in
    docsLater: true, ...(cur ? { version: cur.version } : {}),
  }
}

const low = (s: string) => s.trim().toLowerCase()
/** The product families an item file touches: those it names and those its items are already in, with what their variants differ by. */
export async function familiesForImport(d: Data, recs: ImportRecord[]): Promise<{ families: FamilyHere[]; familySkus: string[] }> {
  const named = new Set(recs.map(r => low(r.values.family ?? '')).filter(Boolean))
  const mine = new Set(recs.filter(r => [1, 2, 3, 4].some(n => r.values[`attr${n}Value`])).map(r => d.items.find(i => i.sku.toUpperCase() === (r.values.sku ?? '').trim().toUpperCase())?.familySku).filter((s): s is string => !!s))
  if (!named.size && !mine.size) return { families: [], familySkus: [] }
  const { rows } = await templatesOnServer()
  const families: FamilyHere[] = []
  for (const t of rows.filter(t => named.has(low(t.name)) || named.has(low(t.sku)) || mine.has(t.sku))) {
    const f = await templateOnServer(t.sku)
    families.push({ sku: f.sku, name: f.name, attributes: f.attributes.map(a => ({ name: a.name, values: a.values.map(v => v.value) })), variants: f.variants.map(v => ({ sku: v.sku, values: v.values })) })
  }
  return { families, familySkus: rows.map(t => t.sku) }
}
/** Adds what the check said is not set up yet: list values, category levels (each under its parent) and the attributes of a category. Returns what was added, and the first refusal. */
export async function addMissingOnServer(d: Data, missing: MissingValue[]): Promise<{ added: string[]; problem: string }> {
  const added: string[] = []; let problem = ''
  const key = (p: string[]) => p.map(low).join(' › '), ids = new Map(catNodes(d).map(n => [low(n.path), n.id]))
  const ORDER = { city: 0, item_category: 1, item_group: 2, node: 3, attribute: 4 }
  // categories first: a group is added under its category, an attribute to a category that is there
  for (const m of [...missing].sort((a, b) => ORDER[a.list] - ORDER[b.list] || ('path' in a && 'path' in b ? a.path.length - b.path.length : 0))) {
    try {
      if (m.list === 'node') {
        const parent = m.path.length > 1 ? ids.get(key(m.path.slice(0, -1))) : null
        // its own parent was refused just before, and that is the reason to show
        if (parent === undefined) continue
        ids.set(key(m.path), (await catNewOnServer(m.name, parent)).id)
      } else if (m.list === 'attribute') {
        const cat = ids.get(key(m.path))
        if (!cat) continue
        await catAttrNewOnServer(cat, { name: m.name, unit: m.unit, kind: 'text', options: [], required: false, filterable: true })
      } else await listValueOnServer(m.list, m.parent ? { name: m.name, parent: m.parent } : { name: m.name })
      added.push(m.name)
    } catch (e) { problem ||= `${m.name}: ${msg(e)}` }
  }
  return { added, problem }
}
const dec4 = (x: number) => String(Math.round(x * 1e4) / 1e4)
/** Makes one product family, or adds to one already here, with the file's items as its variants. The rest of each item (packs, VAT,
 *  shelf…) is saved after it, as on the item form. Returns the items made and why the others were not. */
async function familyOnServer(c: Data, p: FamilyPlan): Promise<{ made: Set<string>; problem: string }> {
  const made = new Set<string>(), item = (sku: string) => c.items.find(i => i.sku === sku)!
  const variant = (r: FamilyPlan['rows'][number]) => { const it = item(r.sku); return { values: Object.fromEntries(p.vary.map(a => [a, specValue(r.spec, a)])), sku: r.sku, name: it.name.slice(0, 200), ...(it.barcode ? { barcode: it.barcode } : {}), uom: it.uom, cost: dec4(it.cost), price: dec4(it.price), ...(it.description ? { description: it.description } : {}) } }
  let left = [...p.rows], here = !!p.here
  try {
    if (!here) {
      // the server makes a family with at most 20 values of an attribute and 200 variants at a time; the others are added to it
      const first: typeof left = []
      for (const r of left) if (first.length < 200 && p.vary.every(a => valuesOf([...first, r], a).length <= 20)) first.push(r)
      const t = item(first[0]!.sku), same = (f: (i: Item) => string | undefined) => p.rows.every(r => f(item(r.sku)) === f(t)) ? f(t) ?? '' : ''
      await createFamilyOnServer({ sku: p.sku, name: p.name, brand: same(i => i.brand), description: '', catId: t.catId ?? null, spec: sharedSpec(p.rows, p.vary), uom: t.uom, cost: dec4(t.cost), price: dec4(t.price), ...(t.taxCode ? { taxCode: t.taxCode } : {}),
        attributes: p.vary.map(name => ({ name, values: valuesOf(first, name).map(value => ({ value })) })), variants: first.map(variant) })
      for (const r of first) made.add(r.sku)
      left = left.filter(r => !made.has(r.sku)); here = true
    }
    while (left.length) {
      const some = left.slice(0, 200)
      await extendFamilyOnServer(p.sku, { attributes: p.vary.map(name => ({ name, values: valuesOf(some, name) })), existing: [], spec: {}, variants: some.map(variant) })
      for (const r of some) made.add(r.sku)
      left = left.slice(200)
    }
    return { made, problem: '' }
  } catch (e) { return { made, problem: msg(e) } }
}

export async function importOnServer(d: Data, kind: ImportKind, rows: CheckedRow[], o: ImportOptions, by: string): Promise<ServerImportResult> {
  const out: ServerImportResult = { created: 0, updated: 0, skipped: rows.filter(r => r.status === 'skip').length, failed: [], posted: [] }
  const ok = rows.filter(r => r.status === 'new' || r.status === 'update')
  // the demo's own mapping, on a copy: what each record would look like once imported
  const c = structuredClone(d)
  applyRows(c, kind, rows, o, by)
  const branchId = d.warehouses.find(w => w.id === o.wh)?.branchId ?? d.warehouses[0]?.branchId ?? ''
  const rowOf = (pred: (r: CheckedRow) => boolean) => ok.find(pred) ?? { line: 0, label: '' }
  const failRow = (r: { line: number; label: string }, e: unknown) => out.failed.push({ line: r.line, label: r.label, message: msg(e) })

  if (kind === 'items') {
    const before = new Set(d.items.map(i => i.sku.toUpperCase()))
    const openIds = new Set(c.openings.filter(x => !d.openings.some(y => y.id === x.id)).map(x => x.id))
    // units the file uses that are not here yet, as the check says: they go in before the items that need them
    for (const u of simpleUnits(c).filter(x => !simpleUnits(d).some(y => y.code === x.code))) {
      try { await unitOnServer({ code: u.code, name: u.name, whole: u.whole, uqc: u.uqc }) } catch (e) { failRow({ line: 0, label: u.code }, e) }
    }
    // product families first, with their items; what the family call does not carry is saved on each item below
    const inFamily = new Map<string, { made: boolean; problem: string }>()
    for (const p of familyPlans(d, ok, o)) {
      const f = await familyOnServer(c, p)
      for (const r of p.rows) inFamily.set(r.sku, { made: f.made.has(r.sku), problem: `Product family ${p.name}: ${f.problem}` })
    }
    for (const r of ok) {
      const sku = (r.values.sku ?? '').trim().toUpperCase()
      const it = c.items.find(i => i.sku.toUpperCase() === sku)
      if (!it) continue
      const isNew = !before.has(sku)
      const lines = c.movements.filter(m => openIds.has(m.docId) && m.sku === it.sku).map(m => ({ wh: m.wh, qty: m.qty, cost: m.unitCost ?? it.cost, batch: (m as { batch?: string }).batch, expiry: (m as { expiry?: string }).expiry }))
      const fam = inFamily.get(sku)
      if (fam) {
        if (!fam.made) { failRow(r, fam.problem); continue }
        out.created++
        // the item is there now: a refusal from here on leaves it, so say which part is missing
        try { await saveItemOnServer(it as Item, false) } catch (e) { failRow(r, `Added, but its other details were not saved: ${msg(e)}`); continue }
        if (lines.length) try { const s = await openingStockOnServer(o.date, lines.map(l => ({ ...l, sku: it.sku }))); out.posted.push(...s.docs.map(x => x.docNo)) } catch (e) { failRow(r, `Added, but its opening stock was not posted: ${msg(e)}`) }
        continue
      }
      try {
        if (!isNew && same(d.items.find(i => i.sku.toUpperCase() === sku), it) && !lines.length) { out.skipped++; continue }
        await saveItemOnServer(it as Item, isNew, isNew && lines.length ? { date: o.date, lines } : undefined)
        // opening stock for an item that was already here goes in as an opening stock entry of its own
        if (!isNew && lines.length) { const s = await openingStockOnServer(o.date, lines.map(l => ({ ...l, sku: it.sku }))); out.posted.push(...s.docs.map(x => x.docNo)) }
        if (isNew) out.created++; else out.updated++
      } catch (e) { failRow(r, e) }
    }
  }

  if (kind === 'opening-stock' && ok.length) {
    const openIds = new Set(c.openings.filter(x => !d.openings.some(y => y.id === x.id)).map(x => x.id))
    const lines = c.movements.filter(m => openIds.has(m.docId)).map(m => ({ sku: m.sku, wh: m.wh, qty: m.qty, cost: m.unitCost ?? 0, batch: (m as { batch?: string }).batch, expiry: (m as { expiry?: string }).expiry }))
    // posted together, or none: the server refuses the whole entry if one line is wrong
    try { const s = await openingStockOnServer(o.date, lines); out.created = lines.length; out.posted.push(...s.docs.map(x => x.docNo)) }
    catch (e) { failRow({ line: 0, label: 'Opening stock' }, e) }
  }

  if (kind === 'customers' || kind === 'suppliers') {
    const idMap = new Map<string, string>()
    for (const p of c[kind]) {
      const old = d[kind].find(x => x.id === p.id)
      const r = rowOf(x => (x.values.name ?? '').trim().toLowerCase() === p.name.trim().toLowerCase() || (!!x.values.code && x.values.code.trim().toLowerCase() === p.code.toLowerCase()))
      if (old && same(old, p)) { idMap.set(p.id, p.id); continue }
      try {
        const { id: _i, code: _c, ...rest } = p as Party
        const saved = await savePartyOnServer(kind, old ? p.id : undefined, rest)
        idMap.set(p.id, saved.id)
        if (old) out.updated++; else out.created++
      } catch (e) { failRow(r, e) }
    }
    // their opening invoices or bills, for the parties the server took, in one opening entry
    const invs = kind === 'customers' ? c.invoices.filter(i => i.opening && !d.invoices.some(x => x.id === i.id) && idMap.has(i.customerId)) : []
    const bills = kind === 'suppliers' ? c.bills.filter(b => b.opening && !d.bills.some(x => x.id === b.id) && idMap.has(b.supplierId)) : []
    if (invs.length || bills.length) {
      try {
        const b = await openingBalancesOnServer({ date: o.date, branchId, accounts: [],
          invoices: invs.map(i => ({ customerId: idMap.get(i.customerId)!, ref: i.no, date: i.date, dueDate: i.dueDate, amount: i.total ?? i.net })),
          bills: bills.map(x => ({ supplierId: idMap.get(x.supplierId)!, ref: x.supplierRef ?? '', date: x.date, dueDate: x.dueDate, amount: x.total ?? x.net })) })
        out.posted.push(b.no)
      } catch (e) { failRow({ line: 0, label: 'Opening balances' }, e) }
    }
  }

  if (kind === 'employees') {
    for (const r of ok) {
      const no = (r.values.no ?? '').trim().toLowerCase(), name = (r.values.name ?? '').trim().toLowerCase()
      const e = (no ? c.employees.find(x => x.no.toLowerCase() === no) : undefined) ?? c.employees.find(x => x.name.toLowerCase() === name)
      if (!e) continue
      const old = d.employees.find(x => x.id === e.id)
      try {
        if (old && same(old, e)) { out.skipped++; continue }
        if (old) { const cur = await employeeOnServer(old.id); await updateEmployeeOnServer(old.id, employeeBody(e, cur)); out.updated++ }
        else { await createEmployeeOnServer({ ...employeeBody(e), ...(no ? { empNo: e.no } : {}) }); out.created++ }
      } catch (x) { failRow(r, x) }
    }
  }

  // BRD BR-11: units with their UQC; one already here keeps its code and conversions
  if (kind === 'units') {
    for (const r of ok) {
      const code = r.values.code.trim().toUpperCase(), u = simpleUnits(c).find(x => x.code === code)!
      try {
        if (r.status === 'new') { await unitOnServer({ code, name: u.name, whole: u.whole, uqc: u.uqc }); out.created++ }
        else { await unitUpdateOnServer(code, { name: u.name, uqc: u.uqc ?? '', whole: u.whole }); out.updated++ }
      } catch (e) { failRow(r, e) }
    }
  }

  if (kind === 'accounts') {
    for (const a of c.accounts.filter(x => !d.accounts.some(y => y.code === x.code))) {
      const r = rowOf(x => (x.values.code ?? '').trim() === a.code || (x.values.name ?? '').trim().toLowerCase() === a.name.toLowerCase())
      const g = allGroups(c).find(x => x.id === a.groupId)
      try { await accountOnServer({ code: a.code, name: a.name, type: a.type, ...(g ? { groupId: g.id } : {}) }); out.created++ }
      catch (e) { failRow(r, e) }
    }
    // accounts already here are left as they are on the server: rename or move them in Chart of Accounts
    out.skipped += c.accounts.filter(x => { const y = d.accounts.find(z => z.code === x.code); return y && !same(x, y) }).length
  }

  if (kind === 'ledger-balances' && ok.length) {
    const batch = (c.openingBatches ?? []).find(x => !(d.openingBatches ?? []).some(y => y.id === x.id))
    const j = batch && c.journals.find(x => x.id === batch.journalId)
    const lines = (j?.lines ?? []).filter(l => ok.some(r => r.label.startsWith(`${l.account} `)))
    try {
      const b = await openingBalancesOnServer({ date: o.date, branchId, accounts: lines.map(l => ({ account: l.account, debit: l.debit, credit: l.credit })), invoices: [], bills: [] })
      out.created = lines.length; out.posted.push(b.no)
    } catch (e) { failRow({ line: 0, label: 'Opening ledger balances' }, e) }
  }
  return out
}
