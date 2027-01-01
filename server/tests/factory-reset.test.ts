import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'
import { DEFAULT_LIST_VALUES } from '../src/lists.js'
import { factoryResetEnabled, withoutSecrets } from '../src/routes/factoryreset.js'

let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', SALES = 'aisha@marwacoast.example', WH = 'yousuf@marwacoast.example', HR = 'mariam@marwacoast.example'
const saved = process.env.FACTORY_RESET
before(async () => { process.env.FACTORY_RESET = 'on'; ({ app, owner, teardown } = await setup()) })
after(async () => { process.env.FACTORY_RESET = saved; await teardown?.() })

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const post = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const n = async (sql: string) => Number((await owner.query(sql)).rows[0].n)

test('switched on by FACTORY_RESET=on, off by FACTORY_RESET=off, and without the flag only where a sample password is set', () => {
  assert.equal(factoryResetEnabled({ FACTORY_RESET: 'on' }), true)
  assert.equal(factoryResetEnabled({ FACTORY_RESET: 'off', SEED_PASSWORD: 'x' }), false)
  assert.equal(factoryResetEnabled({ SEED_PASSWORD: 'Profix-demo-2026' }), true)
  assert.equal(factoryResetEnabled({}), false)
})

test('a backup download leaves out passwords, keys and tokens, and nothing else', () => {
  assert.deepEqual(withoutSecrets({
    app_user: [{ id: 'u', email: 'a@b.c', password_hash: 'x', must_change_pw: false }], mail_settings: [{ host: 'h', password_enc: 'x', pass_hint: 'x' }],
    wa_settings: [{ phone: '1', token_enc: 'x', secret_enc: 'x', verify_token: 'x' }], tally_feed_key: [{ id: 'k', token_hash: 'x' }], outside_link: [{ host: 'h', url_enc: 'x', key_enc: 'x' }],
    ai_settings: [{ api_key_enc: 'x', monthly_token_cap: 5 }], approval_request: [{ content_hash: 'c' }], einv_doc: [{ xml_hash: 'd' }], process_snapshot: [{ hash: 'e' }] }),
  { app_user: [{ id: 'u', email: 'a@b.c', must_change_pw: false }], mail_settings: [{ host: 'h' }], wa_settings: [{ phone: '1' }], tally_feed_key: [{ id: 'k' }], outside_link: [{ host: 'h' }],
    ai_settings: [{ monthly_token_cap: 5 }], approval_request: [{ content_hash: 'c' }], einv_doc: [{ xml_hash: 'd' }], process_snapshot: [{ hash: 'e' }] })
})

test('factory reset: Owner only, password and company name checked, backup kept, transactions and masters cleared, setup kept', async () => {
  const o = await login(app, OWNER), f = await login(app, FIN)
  // realistic data on top of the sample: a stock invoice, a part receipt of a PO with a bill, a service invoice, a sister company
  const inv = await post('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] }, o)
  assert.equal(inv.statusCode, 200, inv.body)
  const po = (await post('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 10, unitPrice: 20 }] }, o)).json()
  await post(`/api/purchase-orders/${po.id}/confirm`, {}, o)
  assert.equal((await post(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, o)).statusCode, 200)
  const sister = await post('/api/companies', { name: 'Marwa Sister Co', owner: { name: 'Sam', email: 'sam@sister.example', password: 'Harbour-lamp-2026' } }, o)
  assert.equal(sister.statusCode, 200, sister.body)
  // Process Setup and its approvers are setup, not transactions (Workflow Studio 1A): a published rule, a group, managers, a delegate
  const put = (url: string, payload: object) => app.inject({ method: 'PUT', url, payload, headers: { cookie: o } })
  assert.equal((await get('/api/process/setup', o)).statusCode, 200)
  const uid = async (email: string) => String((await owner.query('SELECT id FROM app_user WHERE email=$1', [email])).rows[0].id)
  const [finId, salId] = [await uid(FIN), await uid(SALES)]
  const group = await put('/api/process/groups', { name: 'Committee', members: [finId] }); assert.equal(group.statusCode, 200, group.body)
  const ppl = await put('/api/process/people', { branches: [{ id: 'BR-DXB', managerId: finId }], heads: [{ department: 'Sales', userId: finId }], users: [{ id: salId, department: 'Sales', managerId: finId }] }); assert.equal(ppl.statusCode, 200, ppl.body)
  const dr = await put('/api/process/templates/pt-sales/draft', { definition: { approvals: [{ id: 'r', name: 'All orders', gate: 'sales_order.confirm', conditions: {}, levels: [{ groups: [group.json().id] }] }] } }); assert.equal(dr.statusCode, 200, dr.body)
  assert.equal((await post('/api/process/templates/pt-sales/publish', { note: 'before the reset' }, o)).statusCode, 200)
  const setupOf = async () => { const x = (await get('/api/process/setup', o)).json(); return { live: x.templates.map((t: { id: string; live?: { versionNo: number; definition: object } }) => [t.id, t.live?.versionNo, t.live?.definition]), heads: x.heads, groups: x.groups, managers: x.branches.map((b: { id: string; managerId: string | null }) => [b.id, b.managerId]), reports: x.users.map((u: { id: string; managerId: string | null }) => [u.id, u.managerId]) } }
  const setupBefore = await setupOf()
  // working hours and holidays (Workflow Studio 2D) are setup too, the company's own and a branch's
  await owner.query(`INSERT INTO work_calendar (company_id, branch_id, active, hours) VALUES ('marwa','',true,'[null,{"from":"09:00","to":"18:00"},null,null,null,null,null]'), ('marwa','BR-SHJ',true,'[null,null,null,null,null,null,null]')`)
  await owner.query(`INSERT INTO work_holiday (company_id, id, name, from_date, to_date) VALUES ('marwa','wh-reset','National Day','2026-12-02','2026-12-03')`)
  await owner.query(`UPDATE company SET books_closed_through = current_date - 400 WHERE id='marwa'`)

  // item categories (22 Dec): the sample's, and one made on the tree with a subcategory; the sister company has its own of the same name
  const cat = await post('/api/item-categories', { name: 'Reset Fasteners', parentId: null }, o); assert.equal(cat.statusCode, 200, cat.body)
  const sub = await post('/api/item-categories', { name: 'Reset Bolts', parentId: cat.json().id }, o); assert.equal(sub.statusCode, 200, sub.body)
  await owner.query(`INSERT INTO list_value (company_id, list, code, name) VALUES ('marwa-sister-co','item_category','Reset Fasteners','Reset Fasteners')`)
  const CATS = `list IN ('item_category','item_group')`
  assert.ok(await n(`SELECT count(*) n FROM list_value WHERE company_id='marwa' AND ${CATS}`) >= 4)
  // brands, units and lists (23 Dec): a brand, an added city, country and cost centre, an own list with a value, a unit and a compound unit
  const okPost = async (url: string, body: object) => { const x = await post(url, body, o); assert.equal(x.statusCode, 200, `${url} ${x.body}`); return x.json() }
  await okPost('/api/lists/brand', { name: 'Reset Brand' }); await okPost('/api/lists/city', { name: 'Reset City', parent: 'AE' })
  await okPost('/api/lists/country', { code: 'ZW', name: 'Zimbabwe' }); await okPost('/api/lists/cost_centre', { code: 'EXTRA', name: 'Extra' })
  const own = await okPost('/api/list-defs', { label: 'Reset Finish', appliesTo: ['item'] })
  await okPost(`/api/lists/${own.list}`, { name: 'Matt' })
  await okPost('/api/uoms', { code: 'RSTU', name: 'Reset unit', decimals: 0 })
  await owner.query(`INSERT INTO uom_compound (company_id, code, first, factor, second) VALUES ('marwa','RSTU of 5 PCS','RSTU',5,'PCS') ON CONFLICT DO NOTHING`)
  await owner.query(`INSERT INTO list_value (company_id, list, code, name) VALUES ('marwa-sister-co','brand','Reset Brand','Reset Brand')`)
  const sisterUnits = await n(`SELECT count(*) n FROM uom WHERE company_id='marwa-sister-co'`)
  const codes = async (list: string) => (await owner.query(`SELECT code FROM list_value WHERE company_id='marwa' AND list=$1 ORDER BY code`, [list])).rows.map(x => String(x.code))
  const currencies = await codes('currency')

  const before = {
    users: await n(`SELECT count(*) n FROM app_user WHERE company_id='marwa'`), roles: await n(`SELECT count(*) n FROM role WHERE company_id='marwa'`),
    accounts: await n(`SELECT count(*) n FROM account WHERE company_id='marwa'`), wh: await n(`SELECT count(*) n FROM warehouse WHERE company_id='marwa'`),
    sisterParties: await n(`SELECT count(*) n FROM app_user WHERE company_id='marwa-sister-co'`),
  }
  assert.ok(await n(`SELECT count(*) n FROM journal WHERE company_id='marwa'`) > 0)

  // the preview: Owner only
  for (const who of [FIN, SALES, WH, HR]) {
    const c = await login(app, who)
    assert.deepEqual((await get('/api/company/factory-reset', c)).json(), { enabled: false }, who)
    assert.equal((await post('/api/company/factory-reset', { password: PW, confirmName: 'Marwa Coast Trading LLC' }, c)).statusCode, 403, who)
  }
  const pv = (await get('/api/company/factory-reset', o)).json()
  assert.equal(pv.enabled, true); assert.equal(pv.company, 'Marwa Coast Trading LLC')
  assert.ok(pv.total > 50, String(pv.total))
  assert.ok(pv.areas.some((a: { area: string }) => a.area === 'Sales'))
  // each category is counted once, though the first two levels are on the lists and in the tree
  const catRows = pv.areas.find((a: { area: string }) => a.area === 'Item categories').rows
  assert.equal(catRows, await n(`SELECT count(*) n FROM item_cat WHERE company_id='marwa'`) + await n(`SELECT count(*) n FROM item_cat_attr WHERE company_id='marwa'`))
  assert.ok(pv.areas.find((a: { area: string }) => a.area === 'Brands, units and lists').rows >= 8)
  assert.ok(pv.tables.party > 0 && pv.tables.item > 0 && pv.tables.employee > 0 && pv.tables.sales_invoice > 0)
  assert.equal(pv.tables.app_user, undefined); assert.equal(pv.tables.account, undefined)

  // wrong password, wrong name: nothing changes
  assert.equal((await post('/api/company/factory-reset', { password: 'nope', confirmName: 'Marwa Coast Trading LLC' }, o)).statusCode, 401)
  const wrongName = await post('/api/company/factory-reset', { password: PW, confirmName: 'Marwa Coast' }, o)
  assert.equal(wrongName.statusCode, 400); assert.match(wrongName.json().message, /company name/)
  assert.ok(await n(`SELECT count(*) n FROM sales_invoice WHERE company_id='marwa'`) > 0)
  assert.equal(await n(`SELECT count(*) n FROM company_backup`), 0)

  // the reset (the name is matched without regard to case or spaces around it)
  const r = await post('/api/company/factory-reset', { password: PW, confirmName: '  marwa coast trading llc ' }, o)
  assert.equal(r.statusCode, 200, r.body)
  assert.ok(r.json().rows >= pv.total)

  // cleared: every table the preview counted
  for (const t of Object.keys(pv.tables).filter(x => !['item_category_list', 'list_value', 'uom'].includes(x))) assert.equal(await n(`SELECT count(*) n FROM ${t} WHERE company_id='marwa'`), 0, t)
  assert.equal((await get('/api/company/factory-reset', o)).json().total, 0)
  // categories and subcategories are gone and do not come back when the tree is opened; brands and every other list stay
  assert.equal(await n(`SELECT count(*) n FROM list_value WHERE company_id='marwa' AND ${CATS}`), 0)
  assert.deepEqual((await get('/api/item-categories', o)).json().nodes, [])
  assert.equal(await n(`SELECT count(*) n FROM item_cat WHERE company_id='marwa'`), 0)
  // brands, units and own lists are gone; the standard values, the currencies and what the branches use stay
  assert.deepEqual(await codes('brand'), []); assert.deepEqual(await codes(own.list), [])
  assert.equal(await n(`SELECT count(*) n FROM list_def WHERE company_id='marwa'`), 0)
  assert.deepEqual((await get('/api/uoms', o)).json().map((u: { code: string }) => u.code), ['PCS'])
  assert.equal(await n(`SELECT count(*) n FROM uom_compound WHERE company_id='marwa'`), 0)
  assert.deepEqual(await codes('currency'), currencies)
  assert.deepEqual(await codes('cost_centre'), ['HO', ...(await owner.query(`SELECT cost_centre c FROM department WHERE company_id='marwa'`)).rows.map(x => String(x.c))].sort())
  for (const [list, code, value] of DEFAULT_LIST_VALUES) assert.ok((await codes(list)).includes(code), `${list} ${value}`)
  assert.ok(!(await codes('city')).includes('Reset City')); assert.ok(!(await codes('country')).includes('ZW'))
  assert.equal(await n(`SELECT count(*) n FROM list_value WHERE company_id='marwa-sister-co' AND list='brand'`), 1)
  assert.equal(await n(`SELECT count(*) n FROM uom WHERE company_id='marwa-sister-co'`), sisterUnits)
  assert.equal(await n(`SELECT count(*) n FROM list_value WHERE company_id='marwa-sister-co' AND ${CATS}`), 1)
  assert.deepEqual(await setupOf(), setupBefore, 'Process Setup, groups and managers are kept')
  assert.equal(await n(`SELECT count(*) n FROM work_calendar WHERE company_id='marwa' AND active`), 2, 'working hours are kept')
  assert.equal(await n(`SELECT count(*) n FROM work_holiday WHERE company_id='marwa'`), 1, 'holidays are kept')
  // kept: users, roles, accounts, warehouses; the Owner stays signed in; the closed period is reopened
  assert.equal(await n(`SELECT count(*) n FROM app_user WHERE company_id='marwa'`), before.users)
  assert.equal(await n(`SELECT count(*) n FROM role WHERE company_id='marwa'`), before.roles)
  assert.equal(await n(`SELECT count(*) n FROM account WHERE company_id='marwa'`), before.accounts)
  assert.equal(await n(`SELECT count(*) n FROM warehouse WHERE company_id='marwa'`), before.wh)
  assert.equal(await n(`SELECT count(*) n FROM company WHERE id='marwa' AND books_closed_through IS NULL`), 1)
  assert.equal((await get('/api/auth/me', o)).statusCode, 200)
  // the sister company is untouched
  assert.equal(await n(`SELECT count(*) n FROM app_user WHERE company_id='marwa-sister-co'`), before.sisterParties)
  // append-only guards are back on
  await assert.rejects(owner.query(`DELETE FROM audit_log WHERE company_id='marwa'`), /append-only/)
  const trg = await n(`SELECT count(*) n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'D'`)
  assert.equal(trg, 0)
  // recorded in the audit trail
  assert.equal(await n(`SELECT count(*) n FROM audit_log WHERE company_id='marwa' AND action='factory_reset'`), 1)

  // the backup: listed, downloadable by the Owner only, and it holds what was there
  const list = (await get('/api/company/factory-reset', o)).json().backups
  assert.equal(list.length, 1); assert.equal(list[0].id, r.json().backupId); assert.equal(list[0].by, 'Layla Haddad')
  assert.equal((await get(`/api/company/backups/${list[0].id}`, f)).statusCode, 403)
  const dl = await get(`/api/company/backups/${list[0].id}`, o)
  assert.equal(dl.statusCode, 200); assert.match(String(dl.headers['content-disposition']), /attachment/)
  const bk = dl.json()
  assert.equal(bk.data.sales_invoice.length, pv.tables.sales_invoice); assert.equal(bk.data.party.length, pv.tables.party)
  assert.equal(bk.data.app_user.length, before.users)
  // no passwords or keys in the file, though the kept backup was taken with them
  const kept = (await owner.query(`SELECT data FROM company_backup WHERE id=$1`, [list[0].id])).rows[0].data
  const hashes = kept.app_user.map((u: { password_hash: string }) => u.password_hash)
  assert.ok(hashes.length > 0 && hashes.every((h: string) => h && !dl.body.includes(h)))
  assert.ok(!dl.body.includes('password_hash')); assert.ok(bk.data.app_user.every((u: { email: string; name: string }) => 'email' in u && u.name))
  assert.equal(bk.data.company[0].name, 'Marwa Coast Trading LLC')

  assert.ok(bk.data.list_value.some((v: { list: string; code: string }) => v.list === 'item_category' && v.code === 'Reset Fasteners'), 'the backup holds the categories')
  assert.ok(bk.data.list_value.some((v: { list: string; code: string }) => v.list === 'brand' && v.code === 'Reset Brand') && bk.data.uom.some((u: { code: string }) => u.code === 'RSTU'), 'and the brands and units')
  // a company reset before this change (items gone, categories still on the lists) can be reset again to clear them
  await owner.query(`INSERT INTO list_value (company_id, list, code, name, parent) VALUES ('marwa','item_category','Left Over','Left Over',NULL), ('marwa','item_group','Left Sub','Left Sub','Left Over')`)
  const again = (await get('/api/company/factory-reset', o)).json()
  assert.deepEqual(again.areas.filter((a: { area: string }) => a.area === 'Item categories'), [{ area: 'Item categories', rows: 2 }])
  assert.equal((await post('/api/company/factory-reset', { password: PW, confirmName: 'Marwa Coast Trading LLC' }, o)).statusCode, 200)
  assert.equal(await n(`SELECT count(*) n FROM list_value WHERE company_id='marwa' AND ${CATS}`), 0)
  // the same category name can be used again
  assert.equal((await post('/api/item-categories', { name: 'Reset Fasteners', parentId: null }, o)).statusCode, 200)

  // the company works again from empty: new customer, item, opening and an invoice, with numbering from 1
  const c = await post('/api/customers', { name: 'After Reset LLC', city: 'Dubai' }, o)
  assert.equal(c.statusCode, 200, c.body)
  const it = await post('/api/items', { brand: 'Generic', sku: 'NEW-1', name: 'New item after reset', uom: 'PCS', salePrice: '50', stdCost: '30', opening: [{ wh: 'WH-DXB-MAIN', qty: 10, unitCost: '30' }] }, o)
  assert.equal(it.statusCode, 200, it.body)
  const inv2 = await post('/api/sales-invoices', { customerId: c.json().id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'NEW-1', qty: 3 }] }, o)
  assert.equal(inv2.statusCode, 200, inv2.body)
  assert.match(inv2.json().docNo, /-00001$/)
})

test('switched off: not offered and refused even to the Owner', async () => {
  process.env.FACTORY_RESET = 'off'
  try {
    const o = await login(app, OWNER)
    assert.deepEqual((await get('/api/company/factory-reset', o)).json(), { enabled: false })
    assert.equal((await post('/api/company/factory-reset', { password: PW, confirmName: 'Marwa Coast Trading LLC' }, o)).statusCode, 404)
  } finally { process.env.FACTORY_RESET = 'on' }
})
