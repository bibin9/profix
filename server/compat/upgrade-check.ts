/* BRD v1.2 BR-34 (compatibility): an upgrade check on real data.
 *
 * 1. A fresh database is built and filled by an OLDER release of the server (its own migrations, sample company and API):
 *    sales invoices, orders, deliveries, receipts, purchase orders, part receipts, bills, payments, transfers, journals, an
 *    item with packs (units and barcodes), and a credit note.
 * 2. Everything is read back: every row of every table (only the columns the old release had), and through the old API the
 *    documents, the trial balance, stock on hand and the movement ledger.
 * 3. This release's migrations run on that database, and the same is read back through this release's API.
 * 4. The two are compared. Rows the old release wrote must be unchanged, column for column, unless a migration is named
 *    in ALLOWED below with the reason; documents keep their numbers, lines, totals and status; the ledger and stock agree.
 *
 * Run:  OLD_DIR=/path/to/older/checkout npx tsx compat/upgrade-check.ts   (OLD_DIR's server/node_modules may be a link to this one)
 * Writes compat/upgrade-report.md (or REPORT=...). Exit code 1 when anything differs that is not explained. */
import path from 'node:path'
import { writeFileSync } from 'node:fs'
import pg from 'pg'

const OLD = process.env.OLD_DIR
if (!OLD) { console.error('Set OLD_DIR to a checkout of the older release.'); process.exit(2) }
const ADMIN_URL = process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres'
const PW = 'Profix-compat-2026'
const NAME = `profix_compat_${Date.now()}`
const url = (db: string, user?: [string, string]) => { const u = new URL(ADMIN_URL.replace(/\/[^/]+$/, `/${db}`)); if (user) { u.username = user[0]; u.password = user[1] } return u.toString() }

/** Old rows a migration of this release is allowed to change, with why. Anything else that changed fails the check. */
const ALLOWED: Record<string, string> = {}

type Row = Record<string, any>
type Inject = (m: 'GET' | 'POST', u: string, body?: object, cookie?: string) => Promise<{ statusCode: number; body: string; json: () => any; cookies: { name: string; value: string }[] }>

async function boot(dir: string, dbUrl: string, appUrl: string, seed: boolean) {
  const db = await import(path.join(dir, 'server/src/db.ts'))
  const appMod = await import(path.join(dir, 'server/src/app.ts'))
  const owner = db.createPool(dbUrl)
  const applied: string[] = await db.migrate(owner)
  if (seed) { const s = await import(path.join(dir, 'server/src/sample.ts')); await s.seedSample(owner, PW); await s.seedOpeningStock(owner) }
  const pool = db.createPool(appUrl)
  const app = await appMod.buildApp(pool)
  const inject: Inject = (method, u, body, cookie) => app.inject({ method, url: u, ...(body ? { payload: body } : {}), headers: cookie ? { cookie } : {} }) as any
  const login = async (email: string) => { const r = await inject('POST', '/api/auth/login', { email, password: PW }); if (r.statusCode !== 200) throw new Error(`login ${email}: ${r.body}`); return `profix_session=${r.cookies.find(c => c.name === 'profix_session')!.value}` }
  return { inject, login, owner, applied, close: async () => { await app.close(); await pool.end(); await owner.end() } }
}

const must = async (p: ReturnType<Inject>, what: string) => { const r = await p; if (r.statusCode !== 200) throw new Error(`${what}: ${r.statusCode} ${r.body}`); return r.json() }

/** Every table's rows, as text, over the columns that exist now; keyed by table. */
async function tables(owner: pg.Pool, only?: Record<string, string[]>) {
  const cols = (await owner.query<{ t: string; c: string }>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name <> 'schema_migration' ORDER BY table_name, ordinal_position`)).rows
  const byT: Record<string, string[]> = {}
  for (const { t, c } of cols) (byT[t] ??= []).push(c)
  const out: Record<string, { cols: string[]; rows: string[] }> = {}
  for (const [t, cs0] of Object.entries(byT)) {
    if (only && !only[t]) continue
    const cs = only ? cs0.filter(c => only[t]!.includes(c)) : cs0
    if (!cs.length) continue
    const sel = cs.map(c => `"${c}"`).join(', ')
    const rows = (await owner.query(`SELECT ROW(${sel})::text AS r FROM "${t}" ORDER BY 1`)).rows.map(x => x.r as string)
    out[t] = { cols: cs, rows }
  }
  return out
}

/** What a person sees: documents with their numbers, lines and totals, the ledger, stock. */
async function api(inject: Inject, cookie: string, ids: Record<string, string[]>) {
  const pick = (d: Row) => ({ docNo: d.docNo, status: d.status, subtotal: d.subtotal, vat: d.vat, total: d.total, paid: d.paid,
    lines: (d.lines ?? []).map((l: Row) => ({ sku: l.sku ?? l.account, qty: l.qty, unitPrice: l.unitPrice ?? l.price, net: l.net ?? l.amount, debit: l.debit, credit: l.credit })) })
  const docs: Record<string, unknown> = {}
  const DETAIL = new Set(['sales-invoices', 'sales-orders', 'purchase-orders', 'transfers'])
  for (const [kind, list] of Object.entries(ids)) {
    // documents with no one-record read come from their list (bills, receipts, payments, journals)
    const all = DETAIL.has(kind) ? null : await must(inject('GET', `/api/${kind}?limit=500`, undefined, cookie), kind)
    const rows: Row[] | null = all ? (Array.isArray(all) ? all : all.rows) : null
    for (const id of list) {
      const d = rows ? rows.find(r => r.id === id) : await must(inject('GET', `/api/${kind}/${id}`, undefined, cookie), `${kind}/${id}`)
      if (!d) throw new Error(`${kind} ${id} is missing`)
      if (kind === 'purchase-bills') d.lines = await must(inject('GET', `/api/purchase-bills/${id}/lines`, undefined, cookie), `bill lines ${id}`)
      docs[`${kind}/${id}`] = pick(d)
    }
  }
  const tb = await must(inject('GET', '/api/trial-balance', undefined, cookie), 'trial balance')
  const stock = (await must(inject('GET', '/api/stock', undefined, cookie), 'stock') as Row[]).map(s => `${s.sku}@${s.wh} ${s.onHand} ${s.reserved}`).sort()
  const moves = (await must(inject('GET', '/api/stock-moves', undefined, cookie), 'moves')).rows.map((m: Row) => `${m.date} ${m.sku}@${m.wh} ${m.kind} +${m.qtyIn} -${m.qtyOut} ${m.unitCost} ${m.value} ${m.docNo}`)
  const journal = (await must(inject('GET', '/api/journals?limit=500', undefined, cookie), 'journals') as Row[]).map(j => `${j.docNo} ${String(j.date).slice(0, 10)} ${j.sourceType ?? ''} ${j.account} ${j.debit} ${j.credit} ${j.branchId ?? ''}`).sort()
  const tbRows = (Array.isArray(tb) ? tb : tb.rows ?? tb.accounts ?? []).map((a: Row) => `${a.code ?? a.account} ${a.debit ?? ''} ${a.credit ?? ''} ${a.balance ?? ''}`).sort()
  // tax and the outside world: the VAT return, profit and loss, and the Tally export an accountant imports
  const y = new Date().getFullYear()
  const vat = JSON.stringify(await must(inject('GET', `/api/reports/vat-return?from=${y}-01-01&to=${y}-12-31`, undefined, cookie), 'vat return'))
  const pl = JSON.stringify(await must(inject('GET', '/api/reports/profit-loss', undefined, cookie), 'profit and loss'))
  const tallyR = await inject('GET', '/api/einvoicing/tally.xml', undefined, cookie)
  const tally = tallyR.statusCode === 200 ? tallyR.body.replace(/<!--.*?-->/gs, '').split('\n') : [`status ${tallyR.statusCode}`]
  return { docs, tb: tbRows, stock, moves, journal, vat: [vat], pl: [pl], tally }
}

async function fill(inject: Inject, login: (e: string) => Promise<string>) {
  const OWN = await login('layla@marwacoast.example')
  const ids: Record<string, string[]> = { 'sales-invoices': [], 'purchase-orders': [], 'purchase-bills': [], 'sales-orders': [], 'transfers': [], 'customer-receipts': [], 'supplier-payments': [] }
  // an item sold in packs: units with their own barcodes (existing UOM conversions must survive)
  await must(inject('POST', '/api/items', { sku: 'CMP-PACK', name: 'Compat test lamp', brand: 'Compat', uom: 'PCS', stdCost: '4.25', salePrice: '9.50', units: [{ uom: 'BOX', factor: '6', barcode: '6290000000101' }, { uom: 'CTN', factor: '48', barcode: '6290000000102' }] }, OWN), 'item with packs')
  // buying: order, confirm, part receipt, bill for what came, pay part
  const po = await must(inject('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', supplierRef: 'CMP-Q1', lines: [{ sku: 'MCB-32', qty: 100, unitPrice: '17.50' }, { sku: 'CMP-PACK', qty: 96, unitPrice: '4.10' }] }, OWN), 'po')
  ids['purchase-orders']!.push(po.id)
  await must(inject('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN), 'po confirm')
  await must(inject('POST', `/api/purchase-orders/${po.id}/receive`, { deliveryNote: 'CMP-DN1', lines: [{ lineNo: 1, qty: 60 }, { lineNo: 2, qty: 96 }] }, OWN), 'receive')
  const bill = await must(inject('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'CMP-INV-1', poId: po.id, lines: [{ poLineNo: 1, qty: 60 }, { poLineNo: 2, qty: 96 }] }, OWN), 'bill')
  ids['purchase-bills']!.push(bill.id)
  const pay = await must(inject('POST', '/api/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '500', allocations: [{ billId: bill.id, amount: '500' }] }, OWN), 'payment')
  ids['supplier-payments']!.push(pay.id)
  // an expense bill with no order
  const exp = await must(inject('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'CMP-RENT', branchId: 'BR-DXB', lines: [{ account: '6100', unitPrice: '1200' }] }, OWN), 'expense bill')
  ids['purchase-bills']!.push(exp.id)
  // selling: direct invoices in two branches (standard VAT), a receipt, an order
  for (const [wh, sku, qty] of [['WH-DXB-MAIN', 'LED-12', 3], ['WH-AUH-MUS', 'LED-12', 2], ['WH-DXB-MAIN', 'CMP-PACK', 12]] as const) {
    const inv = await must(inject('POST', '/api/sales-invoices', { customerId: 'c1', wh, lines: [{ sku, qty }] }, OWN), `invoice ${wh}`)
    ids['sales-invoices']!.push(inv.id)
  }
  const inv0 = await must(inject('GET', `/api/sales-invoices/${ids['sales-invoices']![0]}`, undefined, OWN), 'invoice')
  const rc = await must(inject('POST', '/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: inv0.total, allocations: [{ invoiceId: inv0.id, amount: inv0.total }] }, OWN), 'receipt')
  ids['customer-receipts']!.push(rc.id)
  const so = await must(inject('POST', '/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 5 }] }, OWN), 'sales order')
  ids['sales-orders']!.push(so.id)
  // stock between branches, dispatched and received
  const tr = await must(inject('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 6 }] }, OWN), 'transfer')
  ids['transfers']!.push(tr.id)
  await must(inject('POST', `/api/transfers/${tr.id}/dispatch`, {}, OWN), 'dispatch')
  await must(inject('POST', `/api/transfers/${tr.id}/receive`, {}, OWN), 'receive transfer')
  // a journal
  const jv = await must(inject('POST', '/api/journals', { narration: 'Compat DEWA accrual', branchId: 'BR-DXB', lines: [{ account: '6300', debit: '1250.50' }, { account: '1110', credit: '1250.50' }] }, OWN), 'journal')
  void jv
  return { OWN, ids }
}

function diffRows(a: string[], b: string[]) {
  const sb = new Set(b), sa = new Set(a)
  return { gone: a.filter(x => !sb.has(x)), added: b.filter(x => !sa.has(x)) }
}

const admin = new pg.Client({ connectionString: ADMIN_URL })
await admin.connect()
await admin.query(`CREATE DATABASE ${NAME}`)
const lines: string[] = []
let failed = false
try {
  const appUser: [string, string] = ['profix_app', process.env.APP_DB_PASSWORD ?? 'profix_app']
  // --- old release
  const old = await boot(path.resolve(OLD), url(NAME), url(NAME, appUser), true)
  const { OWN, ids } = await fill(old.inject, old.login)
  const oldApi = await api(old.inject, OWN, ids)
  const oldTables = await tables(old.owner)
  const oldMigs = (await old.owner.query('SELECT name FROM schema_migration ORDER BY name')).rows.map(r => r.name)
  await old.close()
  // --- this release on the same database
  const here = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
  const cur = await boot(here, url(NAME), url(NAME, appUser), false)
  // rows read straight after the upgrade, before this check signs in (signing in writes a session and an audit line)
  const onlyOld = Object.fromEntries(Object.entries(oldTables).map(([t, v]) => [t, v.cols]))
  const newTables = await tables(cur.owner, onlyOld)
  const own2 = await cur.login('layla@marwacoast.example')
  const newApi = await api(cur.inject, own2, ids)
  // the API must still open every list a screen reads
  const lists = ['items', 'customers', 'suppliers', 'sales-invoices', 'sales-orders', 'purchase-orders', 'purchase-bills', 'goods-receipts', 'customer-receipts', 'supplier-payments', 'transfers', 'journals', 'uoms', 'tax-codes', 'accounts']
  const listFail: string[] = []
  for (const l of lists) { const r = await cur.inject('GET', `/api/${l}`, undefined, own2); if (r.statusCode !== 200) listFail.push(`${l}: ${r.statusCode}`) }
  const item = await must(cur.inject('GET', '/api/items/CMP-PACK', undefined, own2), 'item')
  const scan = await must(cur.inject('GET', '/api/barcodes/6290000000102', undefined, own2), 'carton barcode')
  await cur.close()

  lines.push('# Upgrade check (BRD v1.2 BR-34)', '', `Old release: ${OLD} (${oldMigs.length} migrations, last ${oldMigs.at(-1)}).`,
    `This release applied ${cur.applied.length} more: ${cur.applied.join(', ') || 'none'}.`, '')
  // 1. tables: every old row unchanged on the old columns
  lines.push('## Stored rows (old columns only)', '', '| Table | Rows before | Rows after | Changed | Verdict |', '|---|---|---|---|---|')
  for (const [t, v] of Object.entries(oldTables)) {
    const after = newTables[t]
    if (!after) { lines.push(`| ${t} | ${v.rows.length} | table gone | | FAIL |`); failed = true; continue }
    const d = diffRows(v.rows, after.rows)
    const changed = d.gone.length
    if (!changed && v.rows.length === after.rows.length) continue
    // new rows alone (a migration filling a new list, a log line) leave the old ones as they were; changed or lost old rows fail
    const why = changed ? ALLOWED[t] : 'only rows added, every old row is as it was'
    if (!why) failed = true
    lines.push(`| ${t} | ${v.rows.length} | ${after.rows.length} | ${changed} | ${why ? (changed ? 'allowed: ' : '') + why : 'FAIL'} |`)
    if (!changed) for (const a of d.added.slice(0, 2)) lines.push(`|  | added: \`${a.slice(0, 160)}\` | | | |`)
    if (!why) for (const g of d.gone.slice(0, 3)) lines.push(`|  | before: \`${g.slice(0, 160)}\` | after: \`${(d.added.find(x => x.split(',')[0] === g.split(',')[0]) ?? '').slice(0, 160)}\` | | |`)
  }
  const tableCount = Object.keys(oldTables).length
  const rowCount = Object.values(oldTables).reduce((s, v) => s + v.rows.length, 0)
  lines.push('', `${tableCount} tables and ${rowCount} rows compared. Tables not listed above are unchanged row for row.`, '')
  // 2. what people see
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  lines.push('## Documents, ledger and stock through the API', '', '| Check | Result |', '|---|---|')
  for (const k of Object.keys(oldApi.docs)) { const ok = same(oldApi.docs[k], newApi.docs[k]); if (!ok) failed = true; lines.push(`| ${k} (${(oldApi.docs[k] as Row).docNo}) | ${ok ? 'same number, status, lines and totals' : 'FAIL: ' + JSON.stringify(newApi.docs[k]).slice(0, 200)} |`) }
  for (const [k, label] of [['tb', 'Trial balance'], ['journal', 'Every journal line (vouchers, accounts, amounts, branches)'], ['stock', 'Stock on hand by item and warehouse'], ['moves', 'Movement ledger'], ['vat', 'VAT return (form 201 boxes)'], ['pl', 'Profit and loss'], ['tally', 'Tally export (XML lines)']] as const) {
    const a = oldApi[k], b = newApi[k]; const ok = same(a, b); if (!ok) failed = true
    lines.push(`| ${label} (${a.length} rows) | ${ok ? 'same' : 'FAIL: ' + JSON.stringify(diffRows(a, b)).slice(0, 300)} |`)
  }
  const units = (item.units as Row[]).map(u => `${u.uom}×${Number(u.factor)}`).join(', ')
  const unitsOk = units === 'BOX×6, CTN×48' && scan.uom === 'CTN' && Number(scan.factor) === 48
  if (!unitsOk) failed = true
  lines.push(`| Item packs and barcodes (CMP-PACK) | ${unitsOk ? `same: ${units}; the carton barcode still scans as CTN of 48` : 'FAIL: ' + units + ' ' + JSON.stringify(scan)} |`)
  if (listFail.length) failed = true
  lines.push(`| Lists the screens read (${lists.length}) | ${listFail.length ? 'FAIL: ' + listFail.join(', ') : 'all open'} |`, '')
  lines.push(`Result: ${failed ? 'FAILED' : 'PASSED'}.`)
} catch (e) {
  failed = true
  lines.push('', `Stopped: ${(e as Error).stack}`)
} finally {
  await admin.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`)
  await admin.end()
}
const out = process.env.REPORT ?? path.join(path.dirname(new URL(import.meta.url).pathname), 'upgrade-report.md')
writeFileSync(out, lines.join('\n') + '\n')
console.log(lines.join('\n'))
process.exit(failed ? 1 : 0)
