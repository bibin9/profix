import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BRD v1.2 BR-33 (security): role, branch and company access to cost, bank details, imports, masters and the audit trail.
 * The read sweep calls every list endpoint the server has (no path parameters) as each starting role, so a new endpoint that
 * hands out stock cost, bank details or another branch's documents fails here without anyone having to remember to add it. */
let app: FastifyInstance, teardown: () => Promise<void>
const ROLES = { owner: 'layla', finance: 'arjun', warehouse: 'yousuf', sales: 'aisha', hr: 'mariam' } as const
type Role = keyof typeof ROLES
const C = {} as Record<Role, string>
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

before(async () => {
  ({ app, teardown } = await setup())
  for (const [r, u] of Object.entries(ROLES)) C[r as Role] = await login(app, `${u}@marwacoast.example`)
  // bank details on a supplier and a customer, so a leak has something to show
  for (const kind of ['suppliers', 'customers']) {
    const first = (await ok(get(`/api/${kind}?limit=1`, C.owner))).rows[0]
    await ok(send('PUT', `/api/${kind}/${first.id}`, { ...first, bankName: 'Emirates NBD', bankAccountName: first.name, bankAccountNo: '1015550001', iban: 'AE070331234567890123456', swift: 'EBILAEAD' }, C.owner))
  }
})
after(async () => teardown?.())

/** Every GET route under /api with no path parameter, read from the server's own route table. */
function listRoutes(): string[] {
  const out = new Set<string>(); const stack: string[] = []
  for (const raw of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = raw.match(/^([\s│]*)(?:[├└]── )(.*)$/)
    if (!m) continue
    const depth = Math.floor(m[1]!.length / 4)
    let seg = m[2]!; let methods = ''
    const mm = seg.match(/^(.*) \(([A-Z, ]+)\)$/); if (mm) { seg = mm[1]!; methods = mm[2]! }
    stack.length = depth; stack[depth] = seg
    const url = stack.join('')
    if (methods.split(',').map(s => s.trim()).includes('GET') && url.startsWith('/api/') && !/[:*]/.test(url)) out.add(url)
  }
  return [...out].sort()
}

/** Keys anywhere in a JSON answer that carry a value. */
function valuedKeys(v: unknown, out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(v)) v.forEach(x => valuedKeys(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (x !== null && x !== undefined && x !== '') out.set(k, x); valuedKeys(x, out) }
  return out
}
function branchIds(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach(x => branchIds(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if ((k === 'branchId' || k === 'branch') && typeof x === 'string' && /^BR-/.test(x)) out.add(x); branchIds(x, out) }
  return out
}

const COST_KEYS = ['stdCost', 'avgCost', 'unitCost', 'costPrice', 'lastCost', 'landedCost', 'stockValue']
const BANK_KEYS = ['bankAccountNo', 'iban', 'swift', 'accountNo']
/** Endpoints where another branch's figures are meant to show: stock quantities to find stock to transfer (inventory.ts
 *  /stock and /low-stock), the technicians list on service calls (names and their branch, no documents), and the
 *  warehouses a stock request can ask from (BR-109, /transfers/sources: names and branch only, no documents). */
const CROSS_BRANCH_OK = new Set(['/api/stock', '/api/low-stock', '/api/service-calls', '/api/transfers/sources'])
/** HR keeps employees' own bank details for the payroll file (WPS), so those are HR's to see. */
const BANK_OK: Partial<Record<Role, Set<string>>> = { hr: new Set(['/api/employees']) }

test('BR-33 sweep: Sales and HR never get stock cost; only finance viewers get bank details of customers and suppliers; branch-limited users get no other branch\'s documents', async () => {
  const routes = listRoutes()
  assert.ok(routes.length > 100, `only ${routes.length} routes found: the route table format changed`)
  const allowed: Record<Role, string[] | 'all'> = { owner: 'all', finance: 'all', warehouse: ['BR-SHJ'], sales: ['BR-DXB', 'BR-AUH'], hr: 'all' }
  const problems: string[] = []
  let read = 0
  for (const url of routes) {
    for (const role of Object.keys(ROLES) as Role[]) {
      const r = await get(url, C[role])
      if (r.statusCode !== 200 || !String(r.headers['content-type'] ?? '').includes('json')) continue
      read++
      const body = r.json(); const keys = valuedKeys(body)
      // stock cost: finance viewers, and inventory exporters (Owner, Finance, Warehouse), as on the stock screens
      if (role === 'sales' || role === 'hr') for (const k of COST_KEYS) if (keys.has(k)) problems.push(`${role} gets ${k} from ${url}`)
      if (role !== 'owner' && role !== 'finance' && !BANK_OK[role]?.has(url)) for (const k of BANK_KEYS) if (keys.has(k)) problems.push(`${role} gets ${k} from ${url}`)
      const a = allowed[role]
      if (a !== 'all' && !CROSS_BRANCH_OK.has(url)) for (const b of branchIds(body)) if (!a.includes(b)) problems.push(`${role} gets branch ${b} from ${url}`)
    }
  }
  assert.ok(read > 300, `only ${read} answers read`)
  assert.deepEqual(problems, [])
})

test('BR-33: the item master hides standard cost from Sales but not from Finance or Warehouse; the party master hides bank details from Sales and Warehouse', async () => {
  const sal = (await ok(get('/api/items/LED-12', C.sales))); assert.equal(sal.stdCost, null); assert.ok(Number(sal.salePrice) > 0)
  for (const r of ['finance', 'warehouse', 'owner'] as const) assert.ok(Number((await ok(get('/api/items/LED-12', C[r]))).stdCost) > 0, r)
  const list = await ok(get('/api/items?limit=5', C.sales)); assert.ok(list.rows.length && list.rows.every((i: Row) => i.stdCost === null))
  const supFin = (await ok(get('/api/suppliers?limit=1', C.finance))).rows[0]; assert.equal(supFin.iban, 'AE070331234567890123456')
  const supWh = (await ok(get(`/api/suppliers/${supFin.id}`, C.warehouse))); assert.equal(supWh.iban, null); assert.equal(supWh.bankAccountNo, null); assert.equal(supWh.name, supFin.name)
  const cus = (await ok(get('/api/customers?limit=1', C.sales))).rows[0]; assert.equal(cus.iban, null); assert.equal(cus.bankName, null)
})

test('BR-33: a change by someone who cannot see bank details keeps the stored bank details', async () => {
  const cus = (await ok(get('/api/customers?limit=1', C.sales))).rows[0]
  const { bankName: _a, bankAccountName: _b, bankAccountNo: _c, iban: _d, swift: _e, ...rest } = cus
  await ok(send('PUT', `/api/customers/${cus.id}`, { ...rest, phone: '+971 4 555 0101' }, C.sales))
  const after = await ok(get(`/api/customers/${cus.id}`, C.owner))
  assert.equal(after.iban, 'AE070331234567890123456'); assert.equal(after.phone, '+971 4 555 0101')
})

test('BR-33: masters, imports, prices and the audit trail answer only to the roles that hold them', async () => {
  const item = { brand: 'Generic', sku: 'BRD33-X', name: 'Access test item', uom: 'PCS', stdCost: '1', salePrice: '2' }
  const cases: [string, 'POST' | 'GET', string, object | null, Role[]][] = [
    // [what, method, url, body, roles refused]
    ['create an item', 'POST', '/api/items', item, ['sales', 'hr']],
    ['create a ledger account', 'POST', '/api/accounts', { code: '6999', name: 'Access test', type: 'expense' }, ['warehouse', 'sales', 'hr']],
    ['create a price list', 'POST', '/api/price-lists', { name: 'Access test list' }, ['warehouse', 'hr']],
    ['import from Tally', 'POST', '/api/import/tally/preview', { xml: '<ENVELOPE/>' }, ['finance', 'warehouse', 'sales', 'hr']],
    ['read the audit trail', 'GET', '/api/audit', null, ['finance', 'warehouse', 'sales', 'hr']],
    ['read company bank accounts', 'GET', '/api/bank-accounts', null, ['warehouse', 'sales', 'hr']],
    ['read payroll', 'GET', '/api/payroll', null, ['warehouse', 'sales']],
  ]
  const wrong: string[] = []
  for (const [what, method, url, body, refused] of cases)
    for (const role of refused) {
      const r = method === 'GET' ? await get(url, C[role]) : await send('POST', url, body!, C[role])
      if (r.statusCode !== 403) wrong.push(`${role} may ${what}: ${r.statusCode}`)
    }
  assert.deepEqual(wrong, [])
  // and the Owner may do each of them
  const made = await send('POST', '/api/items', item, C.owner); assert.equal(made.statusCode, 200, made.body)
  assert.equal((await get('/api/audit', C.owner)).statusCode, 200)
})

test('BR-33: a Sharjah-only user cannot dispatch stock out of Dubai or read Dubai\'s movement ledger; their own branch still works', async () => {
  const r = await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '1' }], dispatch: true }, C.warehouse)
  assert.equal(r.statusCode, 403, r.body)
  assert.equal((await get('/api/stock-moves?branch=BR-DXB', C.warehouse)).statusCode, 403)
  const own = await ok(get('/api/stock-moves?branch=BR-SHJ', C.warehouse)); assert.ok(own.rows.length > 0)
})

test('BR-33: every change to a master is in the audit trail with who made it', async () => {
  const before = (await ok(get('/api/audit?limit=500', C.owner)) as Row[] | { rows: Row[] })
  const rows = Array.isArray(before) ? before : before.rows
  const mine = rows.filter(a => a.action === 'update' && (a.entity === 'supplier' || a.entity === 'customer'))
  assert.ok(mine.length >= 2, 'the bank detail changes made at the start are audited')
  assert.ok(mine.every(a => a.userName), 'each names who made it')
})
