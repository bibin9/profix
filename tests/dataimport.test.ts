import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, balance } from '../src/lib/engine'
import { journalFor, trialBalance } from '../src/lib/accounting'
import { applyRows, checkRows, defaultOptions, importDef, mapColumns, parseDate, parseDelimited, parseNum, previewBundle, runBundle, sampleRows, templateHeader, toRecords, IMPORT_DEFS, type ImportKind } from '../src/lib/dataimport'
import { readFileSync } from 'node:fs'
import { TALLY_NOTES_AR } from '../src/lib/i18n-tally'
import { readTally, sampleTallyXml, tallyParts, guessWarehouse } from '../src/lib/tally'
import { addDays, today } from '../src/lib/util'

const MAIN = 'WH-DXB-MAIN'
const tb = (d: ReturnType<typeof seedData>) => { const ix = buildIndex(d); const t = trialBalance(ix, journalFor(ix), today()); return { dr: t.rows.reduce((s, r) => s + r.debit, 0), cr: t.rows.reduce((s, r) => s + r.credit, 0) } }
const balanced = (d: ReturnType<typeof seedData>) => { const x = tb(d); return Math.abs(x.dr - x.cr) < 0.05 }
const sheet = (k: ImportKind, rows: string[][]) => { const all = [templateHeader(k), ...rows]; return toRecords(all, mapColumns(importDef(k), all)) }
const opts = (d: ReturnType<typeof seedData>) => ({ ...defaultOptions(d), date: today(), wh: MAIN })

test('reading sheets: CSV with quotes, pasted tabs, numbers and dates in the usual ways', () => {
  assert.deepEqual(parseDelimited('SKU,Item name\n"A-1","Lamp, 9W ""warm"""\n'), [['SKU', 'Item name'], ['A-1', 'Lamp, 9W "warm"']])
  assert.deepEqual(parseDelimited('a\tb\n1\t2'), [['a', 'b'], ['1', '2']])
  assert.equal(parseNum('AED 1,250.50'), 1250.5)
  assert.equal(parseNum('(300)'), -300)
  assert.equal(parseNum('500 Cr'), -500)
  assert.equal(parseNum('abc'), null)
  assert.equal(parseDate('31/03/2026'), '2026-03-31')
  assert.equal(parseDate('31-Mar-2026'), '2026-03-31')
  assert.equal(parseDate('20260331'), '2026-03-31')
  assert.equal(parseDate('2026-02-30'), null)
  assert.equal(parseDate('46112'), '2026-03-31')
})

test('columns are found under title lines, by label or by a common alias, in any order', () => {
  const rows = [['Stock list from old system'], [], ['Qty', 'Item Code', 'Warehouse', 'Unit Cost'], ['5', 'LED-12', 'DXB-MAIN', '9']]
  const cm = mapColumns(importDef('opening-stock'), rows)
  assert.equal(cm.headerRow, 2)
  assert.deepEqual(cm.missing, [])
  const recs = toRecords(rows, cm)
  assert.deepEqual(recs[0], { line: 4, values: { qty: '5', sku: 'LED-12', location: 'DXB-MAIN', rate: '9' } })
  // every template's own header maps every column back
  for (const def of IMPORT_DEFS) assert.equal(Object.keys(mapColumns(def, [templateHeader(def.id)]).map).length, def.cols.length, def.id)
})

test('items: new, updated, bad rows held back; units are added; opening qty posts stock at the go-live date', () => {
  const d = seedData(), o = opts(d)
  const recs = sheet('items', [
    ['NEW-1', 'Flood Light 100W', '', 'Nos', 'Lighting', '', '80', '120', '5', '', '', '', 'CN', 'No', '', '', '10', '', '78'],
    ['NEW-2', 'Conduit 20mm', '', 'BDL', 'Electrical', 'Conduits', '12', '18', '', '', '', '', '', '', '', '', '', '', ''],
    ['LED-12', '', '', '', '', '', '', '41', '', '', '', '', '', '', '', '', '', '', ''],
    ['NEW-1', 'Duplicate', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['NEW-3', 'No price', '', '', '', '', 'abc', '', '', '', '', '', 'China', '', '', '', '', '', ''],
  ])
  const rows = checkRows(d, 'items', recs, o)
  assert.deepEqual(rows.map(r => r.status), ['new', 'new', 'update', 'error', 'error'])
  assert.match(rows[1].notes.join(' '), /BDL will be added/)
  assert.match(rows[4].errors.join(' '), /not a number/)
  assert.match(rows[4].errors.join(' '), /two-letter/)
  const res = applyRows(d, 'items', rows, o, 'u1')
  assert.equal(res.created, 2); assert.equal(res.updated, 1); assert.equal(res.failed, 2)
  assert.equal(d.items.find(i => i.sku === 'NEW-1')!.uom, 'PCS', 'Nos is read as PCS')
  assert.equal(d.items.find(i => i.sku === 'NEW-2')!.group, 'Conduits')
  assert.ok(d.units!.some(u => u.code === 'BDL'))
  assert.equal(d.items.find(i => i.sku === 'LED-12')!.price, 41)
  assert.equal(balance(d, 'NEW-1', MAIN), 10)
  assert.equal(res.posted.length, 1)
  assert.ok(d.audit.some(a => a.action === 'Data imported'))
  assert.ok(balanced(d))
  // importing the same file again with "new only" changes nothing
  const again = checkRows(d, 'items', recs.slice(0, 3), { ...o, mode: 'new-only' })
  assert.deepEqual(again.map(r => r.status), ['skip', 'skip', 'skip'])
})

test('opening stock: by location and batch, rate from value, unknown items and missing batch caught', () => {
  const d = seedData(), o = opts(d)
  const bt = d.items.find(i => i.batchTracked)!, plain = d.items.find(i => !i.batchTracked && !i.hasVariants)!
  const wh2 = d.warehouses[1]
  const before = balance(d, plain.sku, wh2.id)
  const rows = checkRows(d, 'opening-stock', sheet('opening-stock', [
    [plain.sku, wh2.name, '10', '', '125', '', ''],
    [bt.sku, '', '20', '3', '', 'lot-a', addDays(today(), 200)],
    [bt.sku, '', '5', '3', '', '', ''],
    ['NOPE', '', '1', '1', '', '', ''],
    [plain.sku, wh2.code, '2.5', '1', '', '', ''],
  ]), o)
  assert.deepEqual(rows.map(r => r.status), ['new', 'new', 'error', 'error', 'error'])
  assert.match(rows[2].errors[0], /batch/)
  const res = applyRows(d, 'opening-stock', rows, o, 'u1')

  assert.equal(balance(d, plain.sku, wh2.id), before + 10)
  const mv = d.movements.filter(m => m.docNo === res.posted[0])
  assert.equal(mv.find(m => m.sku === plain.sku)!.unitCost, 12.5, 'rate worked out from the value')
  assert.equal(mv.find(m => m.sku === bt.sku)!.batch, 'LOT-A')
  assert.ok(balanced(d))
})

test('customers and suppliers: one row per open invoice, credit balances left out, opening balances posted', () => {
  const d = seedData(), o = opts(d)
  const n0 = d.customers.length
  const rows = checkRows(d, 'customers', sheet('customers', sampleRows(d, 'customers')), o)
  // the third sample has a short TRN on purpose
  assert.deepEqual(rows.map(r => r.status), ['new', 'new', 'error'])
  assert.match(rows[1].notes.join(' '), /More of/)
  const res = applyRows(d, 'customers', rows, o, 'u1')
  assert.equal(res.created, 1)
  assert.equal(d.customers.length, n0 + 1)
  const c = d.customers.find(x => x.name === 'Al Noor Electromechanical LLC')!
  assert.equal(c.creditDays, 45); assert.equal(c.creditLimit, 75000)
  const open = d.invoices.filter(i => i.customerId === c.id && i.opening)
  assert.deepEqual(open.map(i => i.no).sort(), ['OLD-INV-5512', 'OLD-INV-5530'])
  assert.equal(open.reduce((s, i) => s + i.total, 0), 24650)
  assert.ok(balanced(d))
  // a second import cannot give them another opening balance
  const again = checkRows(d, 'customers', sheet('customers', [['', c.name, '', '', '', '', '', '', '', '', '', '100', '', '', '']]), o)
  assert.equal(again[0].status, 'error')
  // a supplier with a debit (advance) balance is created but its balance is left for an advance entry
  const s = checkRows(d, 'suppliers', sheet('suppliers', [['', 'Overpaid Supplier', '', '', '', '', '', '', '', '-500', '', '', '']]), o)
  assert.equal(s[0].status, 'new'); assert.match(s[0].notes.join(' '), /advance/)
  applyRows(d, 'suppliers', s, o, 'u1')
  assert.ok(d.suppliers.some(x => x.name === 'Overpaid Supplier'))
  assert.ok(!d.bills.some(b => b.opening && d.suppliers.find(x => x.id === b.supplierId)?.name === 'Overpaid Supplier'))
})

test('employees: required fields for new staff, IBAN and Emirates ID checked, existing staff updated by number', () => {
  const d = seedData(), o = opts(d)
  const e0 = d.employees[0]
  const rows = checkRows(d, 'employees', [...sheet('employees', sampleRows(d, 'employees')), ...sheet('employees', [[e0.no, '', '', '', '', '', '', '', '', '9999', '', '', '', '', '', '', '', '', '', '', '', '', ''], ['', 'Half Done', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']]).map(r => ({ ...r, line: r.line + 10 }))], o)
  assert.deepEqual(rows.map(r => r.status), ['new', 'error', 'update', 'error'])
  assert.match(rows[1].errors.join(' '), /IBAN/)
  assert.match(rows[3].errors.join(' '), /department/)
  const n0 = d.employees.length
  applyRows(d, 'employees', rows, o, 'u1')
  assert.equal(d.employees.length, n0 + 1)
  const j = d.employees.find(e => e.name === 'Joseph Mathew')!
  assert.match(j.no, /^EMP-\d+$/); assert.equal(j.basic, 2200); assert.equal(j.joinDate, '2022-09-12')
  assert.equal(d.employees.find(e => e.id === e0.id)!.basic, 9999)
})

test('chart of accounts and ledger balances: codes given out by type, AR and stock refused, difference to equity', () => {
  const d = seedData(), o = opts(d)
  const acc = checkRows(d, 'accounts', sheet('accounts', [...sampleRows(d, 'accounts'), ['', 'Bad', 'Nowhere']]), o)
  assert.deepEqual(acc.map(r => r.status), ['new', 'new', 'new', 'error'])
  applyRows(d, 'accounts', acc, o, 'u1')
  const gen = d.accounts.find(a => a.name === 'Generator Rental')!, bank = d.accounts.find(a => a.name === 'RAKBANK Current A/c')!
  assert.equal(gen.type, 'Expense'); assert.match(gen.code, /^6\d{3}$/)
  assert.equal(bank.type, 'Asset'); assert.ok(bank.bank, 'a bank ledger can take receipts and payments')
  const lb = checkRows(d, 'ledger-balances', sheet('ledger-balances', [...sampleRows(d, 'ledger-balances'), ['RAKBANK Current A/c', '5000', '']]), o)
  assert.deepEqual(lb.map(r => r.status), ['new', 'new', 'new', 'error', 'new'])
  applyRows(d, 'ledger-balances', lb, o, 'u1')
  assert.ok(balanced(d))
})

test('Tally: ledgers, bill-wise balances, items and batches come across and the books balance', () => {
  const d = seedData()
  const t = readTally(sampleTallyXml(), d)
  assert.equal(t.company, 'Desert Rose Electricals LLC')
  assert.equal(t.items.length, 3)
  const deb = t.ledgers.find(l => l.name === 'Al Wasl Contracting LLC')!
  assert.equal(deb.root, 'Sundry Debtors', 'a user group under Sundry Debtors')
  assert.equal(deb.bills.length, 2); assert.equal(deb.creditDays, 45); assert.equal(deb.trn, '100456789000003')
  assert.equal(t.ledgers.find(l => l.name === 'Vehicle Loan - Mashreq')!.root, 'Loans (Liability)')
  assert.equal(guessWarehouse(d, 'Sharjah Store', MAIN), d.warehouses.find(w => /sharjah/i.test(w.name))!.id)
  const map = Object.fromEntries(t.godowns.map(g => [g, guessWarehouse(d, g, MAIN)]))
  const { parts, summary } = tallyParts(t, d, map)
  assert.equal(summary.customers, 2); assert.equal(summary.suppliers, 1); assert.equal(summary.items, 3); assert.equal(summary.lots, 5)
  assert.ok(summary.skipped.some(s => s.startsWith('Closing Stock')))
  const o = { ...defaultOptions(d), date: today(), wh: MAIN }
  const pre = previewBundle(d, parts, o, 'u1')
  assert.equal(pre.error, undefined)
  const errs = pre.checks.flatMap(c => c.rows.filter(r => r.status === 'error').map(r => `${c.kind} ${r.label}: ${r.errors.join(' ')}`))
  assert.deepEqual(errs, [])
  assert.ok(!d.customers.some(c => c.name === 'Al Wasl Contracting LLC'), 'the preview changed nothing')
  const ar0 = d.invoices.filter(i => i.opening).length
  runBundle(d, parts, o, 'u1')

  assert.equal(d.invoices.filter(i => i.opening).length, ar0 + 3)
  const seal = d.items.find(i => i.name === 'Silicone Sealant Clear 300ml')!
  assert.ok(seal.batchTracked)
  assert.equal(balance(d, seal.sku, MAIN), 200)
  const cable = d.items.find(i => i.name === 'Copper Cable 2.5 sq mm')!
  assert.equal(cable.uom, 'MTR'); assert.equal(cable.price, 2.9)
  assert.equal(d.accounts.find(a => a.name === 'Mashreq Bank Current A/c')!.bank, true)
  assert.ok(balanced(d))
  // the Tally file was balanced, so stock plus ledgers leave nothing in Opening Balance Equity from this import
  const obe = (dd: typeof d) => { const x = buildIndex(dd); return trialBalance(x, journalFor(x), today()).rows.find(r => r.code === '3100') }
  const fresh = seedData(); const before = obe(fresh)
  const after = obe(d)
  assert.equal(Math.round(((after?.credit ?? 0) - (after?.debit ?? 0)) * 100), Math.round(((before?.credit ?? 0) - (before?.debit ?? 0)) * 100))
})

test('a go-live date inside closed books is refused on every row that would post', () => {
  const d = seedData()
  assert.ok(d.company.lockDate, 'the sample company has closed books')
  const o = { ...defaultOptions(d), date: d.company.lockDate!, wh: MAIN }
  assert.ok(defaultOptions(d).date > d.company.lockDate!, 'the suggested date is open')
  const rows = checkRows(d, 'items', sheet('items', [['LOCK-1', 'Locked', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '5', '', '3'], ['LOCK-2', 'No stock', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']]), o)
  assert.deepEqual(rows.map(r => r.status), ['error', 'new'])
  assert.match(rows[0].errors[0], /closed through/)
})

test('PF8-009: a TRN on an imported customer or supplier is 15 digits starting with 1, unless the record already has it or is abroad', () => {
  const d = seedData()
  for (const kind of ['customers', 'suppliers'] as const) {
    const at = (values: Record<string, string>) => checkRows(d, kind, [{ line: 2, values }], opts(d))[0]!
    for (const trn of ['200234567890123', '10023456789012', '1002345678901234']) assert.deepEqual([at({ name: 'New Co', trn }).status, at({ name: 'New Co', trn }).errors.join()], ['error', 'A UAE TRN is 15 digits starting with 1.'], trn)
    assert.equal(at({ name: 'New Co', trn: '1002 3456 7890 123' }).status, 'new')
    const p = d[kind].find(x => !x.internal && (x.country ?? 'AE') === 'AE')!
    p.trn = '212345678900003'
    assert.deepEqual(at({ name: p.name, trn: '212345678900003' }).errors, [])
    assert.equal(at({ name: p.name, trn: '312345678900003' }).status, 'error')
    p.country = 'SA'
    assert.deepEqual(at({ name: p.name, trn: '312345678900003' }).errors, [])
  }
})

test('Tally: a foreign balance, and money on account that the bills do not cover, come in right', () => {
  const d = seedData()
  const L = (n: string, o: string, bills: string) => `<LEDGER NAME="${n}"><PARENT>Sundry Debtors</PARENT><OPENINGBALANCE>${o}</OPENINGBALANCE>${bills}</LEDGER>`
  const B = (n: string, o: string) => `<BILLALLOCATIONS.LIST><NAME>${n}</NAME><BILLDATE>20261101</BILLDATE><OPENINGBALANCE>${o}</OPENINGBALANCE></BILLALLOCATIONS.LIST>`
  const t = readTally(`<ENVELOPE>${L('Nairobi', '-$1000.00 @ AED 3.6725/$ = -AED 3672.50', '')}${L('Lump', '-5,000.00', B('A', '-4200.00'))}</ENVELOPE>`, d)
  const rows = tallyParts(t, d, {}).parts.find(p => p.kind === 'customers')!.recs.map(r => [r.values.name, r.values.openingBalance, r.values.openingRef])
  assert.deepEqual(rows, [['Nairobi', '3672.5', ''], ['Lump', '4200', 'A'], ['Lump', '800', 'On account']])
})

test('Tally: every note the server writes about a file has its Arabic', () => {
  const src = readFileSync('server/src/routes/imports.ts', 'utf8'), plan = src.slice(src.indexOf('async function plan('), src.indexOf('async function execute('))
  const said = [...plan.matchAll(/(?:errors|warnings)\.push\((`(?:[^`$]|\$\{(?:[^{}])*\}|\$)*`|'(?:[^'\\]|\\.)*')\)/g)].map(m => m[1].slice(1, -1).replace(/\$\{([^{}]*)\}/g, (_x, e: string) => /\? '([^']+)'/.exec(e)?.[1] ?? '7'))
  assert.ok(said.length >= 28, `${said.length} notes read`)
  const notForTheScreen = /^Warehouse 7 does not exist|^Godown 7: warehouse/ // the screen only sends warehouses it was given
  assert.deepEqual(said.filter(s => !notForTheScreen.test(s) && !TALLY_NOTES_AR.some(([re]) => re.test(s))), [])
})
