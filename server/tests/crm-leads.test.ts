import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'

/* CRM stage 1, leads: products of interest and the TRN, one lead for one person, a sheet checked row by row before it is
   saved, changes to many leads at once, and merging two leads into one. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}, U: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as any }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  await ok(req('PUT', '/api/roles/rep', 'layla', { name: 'Sales rep', perms: { sales: ['view', 'create', 'post'], crm: ['view', 'create', 'post'], inventory: ['view'] }, crmScope: 'own' }))
  for (const [k, name, br] of [['sara', 'Sara Khalil', 'BR-SHJ'], ['bilal', 'Bilal Ahmed', 'BR-DXB']] as const) {
    await ok(req('POST', '/api/users', 'layla', { email: `${k}@marwacoast.example`, name, roleId: 'rep', branches: [br], password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE email=$1', [`${k}@marwacoast.example`])
    C[k] = await login(app, `${k}@marwacoast.example`)
    U[k] = (await ok(req('GET', '/api/auth/me', k))).user.id
  }
})
after(async () => teardown?.())
let n = 0
const lead = (who: string, more: object = {}) => ok(req('POST', '/api/leads', who, { name: `Person ${++n} Test`, email: `p${n}@firm${n}.example`, source: 'Website', ...more }))

test('products, type, TRN and a first call are kept; an edit without products leaves them', async () => {
  const l = await lead('aisha', { company: 'Marina Fitout LLC', partyType: 'company', trn: '100123456700003', phone: '+971 50 111 2233', items: [{ sku: 'LED-12', qty: 40, note: 'for the lobby' }], followUp: '2027-01-10', rating: 'Hot' })
  assert.deepEqual(l.items, [{ sku: 'LED-12', qty: 40, note: 'for the lobby' }]); assert.equal(l.trn, '100123456700003')
  const acts = (await ok(req('GET', '/api/activities', 'aisha'))).filter((a: any) => a.relId === l.id)
  assert.equal(acts.length, 1); assert.equal(acts[0].type, 'Call'); assert.equal(acts[0].due, '2027-01-10'); assert.equal(acts[0].priority, 'High')
  const e = await ok(req('PUT', `/api/leads/${l.id}`, 'aisha', { name: l.name, company: l.company, email: l.email, phone: l.phone, trn: l.trn, source: 'Referral', version: l.version }))
  assert.equal(e.items.length, 1, 'products left out of an edit stay')
  assert.equal((await ok(req('PUT', `/api/leads/${l.id}`, 'aisha', { name: l.name, email: l.email, source: 'Referral', version: e.version, items: [] }))).items.length, 0)
  await refused(req('POST', '/api/leads', 'aisha', { name: 'A', email: 'a@b.example', source: 'Website', items: [{ sku: 'NOPE', qty: 1 }] }), /not on the item list/)
  await refused(req('POST', '/api/leads', 'aisha', { name: 'A Person', email: 'a@b.example', source: 'Website', trn: '12' }), /TRN/i)
})

test('one lead for one person: the same mobile however typed, email or TRN is refused; an old double can still be edited', async () => {
  const l = await lead('layla', { phone: '+971 50 765 4321', trn: '100999888700003', branchId: 'BR-DXB', ownerId: U.bilal })
  await refused(req('POST', '/api/leads', 'layla', { name: 'Same Man', phone: '050-7654321', source: 'Website' }), new RegExp(l.no))
  await refused(req('POST', '/api/leads', 'layla', { name: 'Same Firm', email: 'z@z.example', trn: '100999888700003', source: 'Website' }), new RegExp(l.no))
  await refused(req('POST', '/api/leads', 'layla', { name: 'Same Mail', email: l.email.toUpperCase(), source: 'Website' }), new RegExp(l.no))
  const hidden = await req('POST', '/api/leads', 'sara', { name: 'Same Man', phone: '0507654321', source: 'Website' })
  assert.equal(hidden.statusCode, 409); assert.ok(!hidden.body.includes(l.no) && !hidden.body.includes(l.name), 'another salesperson\'s lead is not described')
  const chk = await ok(req('POST', '/api/leads/check', 'layla', { name: 'x', phone: '00971507654321' })); assert.match(chk.stop, new RegExp(l.no))
  // two that were already doubles before the rule
  await owner.query(`UPDATE crm_lead SET phone='0507654321' WHERE id=$1`, [(await lead('layla')).id])
  const twin = (await ok(req('GET', '/api/leads', 'layla'))).find((x: any) => x.phone === '0507654321')
  assert.equal((await ok(req('PUT', `/api/leads/${twin.id}`, 'layla', { name: 'Renamed Twin', email: twin.email, phone: twin.phone, source: 'Website', version: twin.version }))).name, 'Renamed Twin')
})

test('a similar company name warns and does not stop', async () => {
  const l = await lead('layla', { company: 'Falcon Crest Joinery LLC' })
  const c = await ok(req('POST', '/api/leads/check', 'layla', { name: 'x', company: 'falcon crest joinery trading', email: 'q@q.example' }))
  assert.equal(c.stop, null); assert.deepEqual(c.similar.map((s: any) => s.id), [l.id])
  assert.equal((await ok(req('POST', '/api/leads/check', 'sara', { name: 'x', company: 'Falcon Crest Joinery' }))).similar.length, 0, 'a lead she may not see is not named')
  assert.equal((await ok(req('POST', '/api/leads/check', 'layla', { id: l.id, name: 'x', company: 'Falcon Crest Joinery LLC' }))).similar.length, 0, 'not itself')
  await lead('layla', { company: 'Falcon Crest Joinery' })
})

test('import: every row checked first, nothing saved; then the good rows are added and the others left out', async () => {
  const before = (await ok(req('GET', '/api/leads', 'layla'))).length
  const rows = [
    { line: 2, values: { name: 'Import One', company: 'Alpha Works', phone: '+971 55 100 0001', source: 'referral', rating: 'hot', estValue: 'AED 12,500', owner: 'Aisha Karim', branch: 'Dubai', products: 'LED-12' } },
    { line: 3, values: { name: 'Import Two', phone: '0551000001' } },
    { line: 4, values: { name: 'Import Three', email: 'not an email', source: 'Moon', estValue: 'lots', owner: 'Nobody Here', products: 'XYZ' } },
    { line: 5, values: { company: 'No Way To Reach LLC' } },
    { line: 6, values: { name: 'Import Five', email: 'five@import.example' } },
  ]
  const c = await ok(req('POST', '/api/leads/import', 'layla', { rows }))
  assert.deepEqual(c.rows.map((r: any) => r.ok), [true, false, false, false, true]); assert.equal(c.added, 0)
  assert.match(c.rows[1].errors.join(), /same as row 2/); assert.equal(c.rows[2].errors.length, 5, c.rows[2].errors.join('|')); assert.match(c.rows[3].errors.join(), /email or a phone/)
  assert.equal((await ok(req('GET', '/api/leads', 'layla'))).length, before, 'the check saves nothing')
  const s = await ok(req('POST', '/api/leads/import', 'layla', { rows, save: true })); assert.equal(s.added, 2)
  const all = await ok(req('GET', '/api/leads', 'layla')); assert.equal(all.length, before + 2)
  const one = all.find((l: any) => l.name === 'Import One')
  assert.equal(one.estValue, 12500); assert.equal(one.owner, 'Aisha Karim'); assert.equal(one.source, 'Referral'); assert.equal(one.rating, 'Hot'); assert.equal(one.branchId, 'BR-DXB'); assert.equal(one.items[0].sku, 'LED-12')
  assert.equal((await ok(req('POST', '/api/leads/import', 'layla', { rows, save: true }))).added, 0, 'the same sheet twice adds nothing twice')
  // someone who keeps only their own cannot give leads away by a sheet, nor to another branch
  const own = await ok(req('POST', '/api/leads/import', 'sara', { rows: [{ line: 2, values: { name: 'Sara Row', phone: '0551000077' } }, { line: 3, values: { name: 'Given Away', phone: '0551000078', owner: 'Bilal Ahmed' } }, { line: 4, values: { name: 'Other Branch', phone: '0551000079', branch: 'Dubai' } }], save: true }))
  assert.deepEqual(own.rows.map((r: any) => r.ok), [true, false, false])
  await refused(req('POST', '/api/leads/import', 'mariam', { rows, save: true }), /role/)
})

test('many at once: owner with the open follow-ups, status, campaign; each refused on its own', async () => {
  const a = await lead('layla', { ownerId: U.bilal, followUp: '2027-01-11' }), b = await lead('layla', { ownerId: U.bilal }), c = await lead('layla')
  await ok(req('POST', `/api/leads/${c.id}/convert`, 'layla', {}))
  const r = await ok(req('POST', '/api/leads/bulk', 'layla', { ids: [a.id, b.id, c.id, 'nope'], ownerId: U.sara, status: 'Contacted' }))
  assert.deepEqual(r.map((x: any) => x.ok), [true, true, false, false]); assert.match(r[2].error, /converted/)
  const got = (await ok(req('GET', '/api/leads', 'sara'))).filter((l: any) => [a.id, b.id].includes(l.id)); assert.equal(got.length, 2); assert.equal(got[0].status, 'Contacted')
  assert.equal((await ok(req('GET', '/api/activities', 'sara'))).find((x: any) => x.relId === a.id).owner, 'Sara Khalil')
  const cross = await ok(req('POST', '/api/leads/bulk', 'bilal', { ids: [a.id], status: 'Qualified' })); assert.equal(cross[0].ok, false, 'no longer his')
  const give = await ok(req('POST', '/api/leads/bulk', 'sara', { ids: [a.id], ownerId: U.bilal })); assert.equal(give[0].ok, false)
  await refused(req('POST', '/api/leads/bulk', 'layla', { ids: [a.id], status: 'Unqualified' }), /why/); await refused(req('POST', '/api/leads/bulk', 'layla', { ids: [a.id] }), /what to change/)
  await refused(req('POST', '/api/leads/bulk', 'mariam', { ids: [a.id], status: 'Qualified' }), /role/)
})

test('merge: one lead stays with both histories; the other number leads to it and takes no more work', async () => {
  const keep = await lead('layla', { company: 'Kept Co', notes: 'first note', items: [{ sku: 'LED-12', qty: 2 }] })
  const gone = await lead('layla', { company: 'Other Co', phone: '+971 52 333 4444', city: 'Ajman', estValue: 900, notes: 'second note', followUp: '2027-01-12', items: [{ sku: 'LED-12', qty: 9 }] })
  await ok(req('POST', `/api/leads/${gone.id}/status`, 'layla', { status: 'Qualified' }))
  await refused(req('POST', `/api/leads/${keep.id}/merge`, 'layla', { from: keep.id }), /another lead/)
  await refused(req('POST', `/api/leads/${keep.id}/merge`, 'sara', { from: gone.id }), /not found|Lead/)
  const m = await ok(req('POST', `/api/leads/${keep.id}/merge`, 'layla', { from: gone.id, take: ['company'] }))
  assert.equal(m.company, 'Other Co', 'taken'); assert.equal(m.email, keep.email, 'kept'); assert.equal(m.phone, '+971 52 333 4444', 'filled'); assert.equal(m.estValue, 900); assert.equal(m.status, 'Qualified'); assert.equal(m.notes, 'first note\nsecond note')
  assert.equal(m.items.length, 1); assert.equal(m.items[0].qty, 2); assert.deepEqual(m.mergedFrom.map((x: any) => x.no), [gone.no])
  assert.ok(!(await ok(req('GET', '/api/leads', 'layla'))).some((l: any) => l.id === gone.id), 'not listed twice')
  assert.ok((await ok(req('GET', '/api/activities', 'layla'))).some((a: any) => a.relId === keep.id && a.due === '2027-01-12'), 'its call moved')
  for (const [u, b] of [['status', { status: 'New' }], ['convert', {}], ['merge', { from: keep.id }]] as const) await refused(req('POST', `/api/leads/${gone.id}/${u}`, 'layla', b), /merged into/)
  const v2 = await ok(req('POST', '/api/leads', 'layla', { name: 'Reuses Email', email: gone.email, source: 'Website' })); assert.ok(v2.id, 'the merged lead\'s old email no longer blocks: it was not kept')
})

test('convert: a person becomes an individual customer with the TRN; the products become the deal lines at list price', async () => {
  const l = await lead('layla', { name: 'Hind Al Ali', partyType: 'individual', company: 'ignored', items: [{ sku: 'LED-12', qty: 10 }] })
  const c = await ok(req('POST', `/api/leads/${l.id}/convert`, 'layla', { deal: { title: 'Villa lights', amount: 0, stage: 'Qualified', expectedClose: '2027-03-01', items: true } }))
  const cust = (await owner.query('SELECT name, party_type, first_name, last_name FROM party WHERE id=$1', [c.customerId])).rows[0]
  assert.deepEqual(cust, { name: 'Hind Al Ali', party_type: 'individual', first_name: 'Hind', last_name: 'Al Ali' })
  const d = (await ok(req('GET', '/api/deals', 'layla'))).find((x: any) => x.id === c.dealId)
  assert.equal(d.lines.length, 1); assert.equal(Number(d.lines[0].qty), 10); assert.ok(Number(d.lines[0].unitPrice) > 0); assert.equal(d.amount, null)
})
