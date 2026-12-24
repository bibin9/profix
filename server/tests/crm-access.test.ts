import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'

/* CRM stage 0: a lead, a deal, an activity and an enquiry belong to a branch and to a user; a user sees those of their
   branches and, when the role says so, only their team's or their own, in every list, panel, search, register and save. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  // a sales team over two branches: Omar manages; Sara (Sharjah), Bilal (Dubai) sell; a sales manager role that sees its team
  const role = async (id: string, name: string, crmScope: string, perms: object) => ok(req('PUT', `/api/roles/${id}`, 'layla', { name, perms, crmScope }))
  const S = { sales: ['view', 'create', 'post'], crm: ['view', 'create', 'post'], inventory: ['view'] }
  await role('rep', 'Sales rep', 'own', S)
  await role('lead-mgr', 'Team leader', 'team', S)
  await role('crm-mgr', 'Sales manager', 'all', { sales: ['view', 'create', 'post', 'export'], crm: ['view', 'create', 'post', 'export'] })
  const user = async (key: string, name: string, roleId: string, branches: string[] | 'all') => {
    const email = `${key}@marwacoast.example`
    await ok(req('POST', '/api/users', 'layla', { email, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE email=$1', [email])
    C[key] = await login(app, email)
    U[key] = (await ok(req('GET', '/api/auth/me', key))).user.id
  }
  await user('omar', 'Omar Nasser', 'lead-mgr', 'all')
  await user('sara', 'Sara Khalil', 'rep', ['BR-SHJ'])
  await user('bilal', 'Bilal Ahmed', 'rep', ['BR-DXB'])
  await user('huda', 'Huda Salem', 'crm-mgr', ['BR-SHJ'])
  U.aisha = 'aisha'; U.layla = (await ok(req('GET', '/api/auth/me', 'layla'))).user.id
})
after(async () => teardown?.())
const U: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as any }
const code = async (r: ReturnType<typeof req>) => (await r).statusCode
const ids = async (url: string, who: string) => ((await ok(req('GET', url, who))) as { id: string }[]).map(x => x.id)
let n = 0
const lead = (who: string, more: object = {}) => ok(req('POST', '/api/leads', who, { name: `Person ${++n} Test`, company: `Firm ${n}`, email: `p${n}@firm${n}.example`, source: 'Website', ...more }))
const deal = (who: string, more: object = {}) => ok(req('POST', '/api/deals', who, { title: `Deal ${++n}`, customerId: 'c3', expectedClose: '2027-03-31', amount: '1000', ...more }))

test('branch: a record of another branch is not listed, opened, searched, changed or followed up by its id', async () => {
  const d = await deal('layla', { wh: 'WH-SHJ', title: 'Sharjah tower lighting' })
  const l = await lead('layla', { branchId: 'BR-SHJ', company: 'Sharjah Fitout' })
  const e = await ok(req('POST', '/api/enquiries', 'layla', { customerId: 'c3', subject: 'Sharjah cable drums', branchId: 'BR-SHJ', lines: [{ sku: 'LED-12', qty: 3 }] }))
  const a = await ok(req('POST', '/api/activities', 'layla', { type: 'Call', subject: 'Call Sharjah Fitout', due: '2027-01-05', related: { kind: 'lead', id: l.id } }))
  assert.equal(a.branchId, 'BR-SHJ', 'a follow-up takes the branch of its lead')
  assert.equal((await ok(req('GET', '/api/deals', 'layla'))).find((x: any) => x.id === d.id).branchId, 'BR-SHJ', 'a deal takes the branch of its store')
  for (const [url, id] of [['/api/deals', d.id], ['/api/leads', l.id], ['/api/enquiries', e.id], ['/api/activities', a.id]] as const) {
    assert.ok(!(await ids(url, 'aisha')).includes(id), `${url}: hidden from Dubai and Abu Dhabi`)
    assert.ok((await ids(url, 'layla')).includes(id), `${url}: seen by the owner of the company`)
    assert.ok((await ids(url, 'huda')).includes(id), `${url}: seen by the Sharjah manager`)
  }
  assert.equal(await code(req('POST', `/api/deals/${d.id}/stage`, 'aisha', { stage: 'Won' })), 404)
  const { version, ...body } = (({ name, company, email, source }) => ({ name, company, email, source, version: l.version }))(l)
  assert.equal(await code(req('PUT', `/api/leads/${l.id}`, 'aisha', { ...body, version })), 404)
  assert.equal(await code(req('POST', `/api/leads/${l.id}/status`, 'aisha', { status: 'Qualified' })), 404)
  assert.equal(await code(req('POST', `/api/leads/${l.id}/convert`, 'aisha', {})), 404)
  for (const x of ['complete', 'cancel']) assert.equal(await code(req('POST', `/api/activities/${a.id}/${x}`, 'aisha', { outcome: 'x' })), 404)
  assert.equal(await code(req('POST', '/api/activities', 'aisha', { type: 'Task', subject: 'x', due: '2027-01-05', related: { kind: 'deal', id: d.id } })), 400, 'no follow-up on a deal they cannot see')
  assert.equal(await code(req('POST', '/api/activities', 'aisha', { type: 'Task', subject: 'x', due: '2027-01-05', related: { kind: 'lead', id: l.id } })), 400)
  for (const x of ['lose', 'submit']) assert.equal(await code(req('POST', `/api/enquiries/${e.id}/${x}`, 'aisha', {})), 404)
  assert.equal(await code(req('PUT', `/api/enquiries/${e.id}`, 'aisha', { customerId: 'c3', subject: 'mine' })), 404)
  assert.equal(await code(req('GET', `/api/related/enquiry/${e.id}`, 'aisha')), 404)
  for (const [k, id] of [['enquiry', e.id], ['deal', d.id]]) {
    assert.equal(await code(req('GET', `/api/history/${k}/${id}`, 'aisha')), 404, `${k} history`)
    assert.equal(await code(req('GET', `/api/history/${k}/${id}`, 'layla')), 200, `${k} history for the owner`)
  }
  assert.equal(await code(req('GET', `/api/attachments?docType=enquiry&docId=${e.id}`, 'aisha')), 404)
  assert.equal(await code(req('GET', `/api/attachments?docType=enquiry&docId=${e.id}`, 'layla')), 200)
  const found = async (who: string, q: string) => (await ok(req('GET', `/api/search?q=${encodeURIComponent(q)}`, who))).groups.flatMap((g: any) => g.hits.map((h: any) => h.id))
  assert.deepEqual(await found('aisha', 'Sharjah tower'), []); assert.ok((await found('layla', 'Sharjah tower')).includes(d.id))
  assert.deepEqual(await found('aisha', 'Sharjah cable'), []); assert.ok((await found('layla', 'Sharjah cable')).includes(e.id))
  // someone else's lead is refused as a duplicate without saying who or what it is
  const dup = await req('POST', '/api/leads', 'aisha', { name: 'Other', company: 'Other', email: l.email, source: 'Website' })
  assert.equal(dup.statusCode, 409); assert.ok(!dup.body.includes(l.no) && !dup.body.includes(l.name), dup.body)
  // choosing a branch that is not theirs
  assert.equal(await code(req('POST', '/api/leads', 'aisha', { name: 'A B', company: 'C', email: 'zz@zz.example', source: 'Website', branchId: 'BR-SHJ' })), 403)
  assert.equal(await code(req('POST', '/api/deals', 'aisha', { title: 'x', customerId: 'c3', expectedClose: '2027-03-31', amount: '5', wh: 'WH-SHJ' })), 403)
  assert.equal(await code(req('POST', '/api/leads', 'layla', { name: 'A B', company: 'C', email: 'zz@zz.example', source: 'Website', branchId: 'BR-NONE' })), 400)
})

test('the enquiry register follows the same rule, with and without a branch', async () => {
  const none = await ok(req('POST', '/api/enquiries', 'layla', { customerId: 'c3', subject: 'For every branch', branchId: null }))
  const shj = await ok(req('POST', '/api/enquiries', 'layla', { customerId: 'c3', subject: 'For Sharjah', branchId: 'BR-SHJ' }))
  const y = new Date().getFullYear()
  const reg = async (who: string, more = '') => (await ok(req('GET', `/api/registers/sales?from=${y}-01-01&to=${y}-12-31&type=enquiry${more}`, who))).rows.map((r: any) => r.id)
  const mine = await reg('aisha'), all = await reg('layla')
  assert.ok(mine.includes(none.id) && !mine.includes(shj.id)); assert.ok(all.includes(none.id) && all.includes(shj.id))
  const byBranch = await reg('layla', '&branchId=BR-SHJ'); assert.ok(byBranch.includes(shj.id) && !byBranch.includes(none.id))
  assert.ok((await ids('/api/enquiries', 'aisha')).includes(none.id), 'no branch: every branch sees it')
})

test('owner: a user by id or by name; an unknown name is kept as typed; the branch follows the owner', async () => {
  const byId = await lead('layla', { ownerId: U.sara }); assert.deepEqual([byId.owner, byId.ownerId, byId.branchId], ['Sara Khalil', U.sara, 'BR-SHJ'])
  const byFirst = await lead('layla', { owner: 'bilal' }); assert.deepEqual([byFirst.owner, byFirst.ownerId, byFirst.branchId], ['Bilal Ahmed', U.bilal, 'BR-DXB'])
  const typed = await lead('layla', { owner: 'Rohan Das' }); assert.deepEqual([typed.owner, typed.ownerId], ['Rohan Das', null])
  assert.equal(await code(req('POST', '/api/leads', 'layla', { name: 'A B', company: 'C', email: 'y1@zz.example', source: 'Website', ownerId: 'nobody' })), 400)
  // the owner in another branch still sees what is theirs
  const own = await lead('layla', { ownerId: U.aisha, branchId: 'BR-SHJ' })
  assert.ok((await ids('/api/leads', 'aisha')).includes(own.id))
  // a save that does not name the branch keeps it, and the converted deal takes the lead's owner and branch
  const again = await ok(req('PUT', `/api/leads/${own.id}`, 'aisha', { name: own.name, company: own.company, email: own.email, source: 'Website', owner: own.owner, version: own.version }))
  assert.deepEqual([again.ownerId, again.branchId], ['aisha', 'BR-SHJ'])
  const c = await ok(req('POST', `/api/leads/${own.id}/convert`, 'layla', { deal: { title: 'T', amount: 500, stage: 'Qualified', expectedClose: '2027-04-30' } }))
  const d = (await ok(req('GET', '/api/deals', 'aisha'))).find((x: any) => x.id === c.dealId)
  assert.deepEqual([d.ownerId, d.branchId], ['aisha', 'BR-SHJ'])
})

test('own: a sales rep sees and keeps their own records only', async () => {
  const mine = await lead('sara'); assert.deepEqual([mine.owner, mine.ownerId, mine.branchId], ['Sara Khalil', U.sara, 'BR-SHJ'], 'no owner given: it is theirs')
  const other = await lead('layla', { ownerId: U.huda, branchId: 'BR-SHJ' })
  const list = await ids('/api/leads', 'sara')
  assert.ok(list.includes(mine.id) && !list.includes(other.id))
  assert.equal(await code(req('POST', `/api/leads/${other.id}/status`, 'sara', { status: 'Qualified' })), 404)
  assert.equal(await code(req('POST', '/api/leads', 'sara', { name: 'A B', company: 'C', email: 'y2@zz.example', source: 'Website', ownerId: U.bilal })), 403)
  assert.equal(await code(req('POST', '/api/leads', 'sara', { name: 'A B', company: 'C', email: 'y3@zz.example', source: 'Website', owner: 'Rohan Das' })), 403)
  const dl = await deal('sara'), dOther = await deal('layla', { ownerId: U.huda, wh: 'WH-SHJ' })
  assert.ok((await ids('/api/deals', 'sara')).includes(dl.id)); assert.ok(!(await ids('/api/deals', 'sara')).includes(dOther.id))
  assert.equal(await code(req('POST', `/api/deals/${dOther.id}/stage`, 'sara', { stage: 'Lost' })), 404)
  assert.equal(await code(req('POST', `/api/deals/${dl.id}/stage`, 'sara', { stage: 'Proposal' })), 200)
  // someone else's call about her lead is part of its history; one about another's lead is not
  const a1 = await ok(req('POST', '/api/activities', 'huda', { type: 'Task', subject: 'Check BOQ', due: '2027-01-06', ownerId: U.huda, related: { kind: 'lead', id: mine.id } }))
  const a2 = await ok(req('POST', '/api/activities', 'huda', { type: 'Task', subject: 'Check BOQ', due: '2027-01-06', ownerId: U.huda, related: { kind: 'lead', id: other.id } }))
  const acts = await ids('/api/activities', 'sara'); assert.ok(acts.includes(a1.id) && !acts.includes(a2.id))
  // an owner that is there may stay when she edits the note
  const kept = await ok(req('PUT', `/api/activities/${a1.id}`, 'sara', { type: 'Task', subject: 'Check the BOQ', due: '2027-01-06', owner: a1.owner, related: { kind: 'lead', id: mine.id } }))
  assert.equal(kept.ownerId, U.huda)
  const setup = await ok(req('GET', '/api/crm-setup', 'sara')); assert.deepEqual([setup.scope, setup.people, setup.canEdit], ['own', [{ id: U.sara, name: 'Sara Khalil' }], false])
})

test('team: a team leader sees their own and their team\'s records, in every branch of theirs', async () => {
  const s = await lead('layla', { ownerId: U.sara }), h = await lead('layla', { ownerId: U.huda })
  assert.ok(!(await ids('/api/leads', 'omar')).includes(s.id), 'no team yet')
  assert.equal(await code(req('POST', '/api/crm-setup/teams', 'omar', { name: 'Projects', managerId: U.omar, members: [U.sara] })), 403, 'a team leader cannot make teams')
  const t = await ok(req('POST', '/api/crm-setup/teams', 'huda', { name: 'Projects', managerId: U.omar, members: [U.sara, U.bilal, U.omar] }))
  assert.deepEqual([...t.members].sort(), [U.sara, U.bilal].sort(), 'the manager is not a member as well')
  assert.equal(await code(req('POST', '/api/crm-setup/teams', 'huda', { name: 'projects', managerId: U.omar })), 409)
  const list = await ids('/api/leads', 'omar'); assert.ok(list.includes(s.id) && !list.includes(h.id))
  const given = await lead('omar', { ownerId: U.bilal }); assert.equal(given.ownerId, U.bilal)
  assert.equal(await code(req('POST', '/api/leads', 'omar', { name: 'A B', company: 'C', email: 'y4@zz.example', source: 'Website', ownerId: U.huda })), 403)
  assert.deepEqual((await ok(req('GET', '/api/crm-setup', 'omar'))).people.map((x: any) => x.name), ['Bilal Ahmed', 'Omar Nasser', 'Sara Khalil'])
  await ok(req('PUT', `/api/crm-setup/teams/${t.id}`, 'huda', { name: 'Projects', managerId: U.omar, members: [U.bilal] }))
  assert.ok(!(await ids('/api/leads', 'omar')).includes(s.id), 'Sara has left the team')
  await ok(req('PUT', `/api/crm-setup/teams/${t.id}`, 'huda', { name: 'Projects', managerId: U.omar, members: [U.bilal], active: false }))
  assert.ok(!(await ids('/api/leads', 'omar')).includes(given.id) || given.ownerId === U.omar, 'a team switched off gives nothing')
})

test('stages: the four there always were until changed; renamed, added, ordered and switched off; deals only in stages in use', async () => {
  const s0 = await ok(req('GET', '/api/crm-setup', 'aisha')); assert.deepEqual(s0.stages.map((x: any) => [x.key, x.probability]), [['Lead', 10], ['Qualified', 25], ['Proposal', 50], ['Negotiation', 75]]); assert.equal(s0.canEdit, false)
  const put = (who: string, stages: object[]) => req('PUT', '/api/crm-setup/stages', who, { stages })
  for (const w of ['aisha', 'arjun', 'yousuf', 'mariam']) assert.equal(await code(put(w, s0.stages)), 403, w)
  const [L, Q, P, N] = s0.stages
  const d = await deal('layla', { stage: 'Negotiation', branchId: 'BR-DXB' })
  const next = await ok(put('huda', [L, { ...Q, probability: 30 }, { label: 'Site survey', probability: 40 }, { ...P, label: 'Quoted' }, N]))
  assert.deepEqual(next.stages.map((x: any) => [x.key, x.label, x.probability]), [['Lead', 'Lead', 10], ['Qualified', 'Qualified', 30], ['Site survey', 'Site survey', 40], ['Proposal', 'Quoted', 50], ['Negotiation', 'Negotiation', 75]])
  await ok(req('POST', `/api/deals/${d.id}/stage`, 'aisha', { stage: 'Site survey' }))
  assert.equal(await code(req('POST', `/api/deals/${d.id}/stage`, 'aisha', { stage: 'Nonsense' })), 400)
  const st = next.stages, off = (key: string) => st.map((x: any) => (x.key === key ? { ...x, active: false } : x))
  assert.equal(await code(put('huda', off('Site survey'))), 409, 'a deal is in it')
  await ok(req('POST', `/api/deals/${d.id}/stage`, 'aisha', { stage: 'Lost', reason: 'Price' }))
  await ok(put('huda', off('Site survey')))
  assert.equal(await code(req('POST', '/api/deals', 'layla', { title: 'x', customerId: 'c3', expectedClose: '2027-03-31', amount: '5', stage: 'Site survey' })), 400, 'switched off')
  assert.equal(await code(put('huda', st.slice(1))), 409, 'a stage cannot be left out')
  assert.equal(await code(put('huda', st.map((x: any) => ({ ...x, active: false })))), 400)
  assert.equal(await code(put('huda', [...st, { label: 'quoted', probability: 5 }])), 400, 'two of one name')
  assert.equal(await code(put('huda', [...st, { label: 'Won', probability: 5 }])), 400)
  assert.equal(await code(put('huda', st.map((x: any) => ({ ...x, probability: 120 })))), 400)
})

test('records from before: the owner and the branch are told only when certain, the name typed is kept, and the rest is matched by hand', async () => {
  const sql = readFileSync(new URL('../migrations/210_crm_foundation.sql', import.meta.url), 'utf8').split('-- Existing records:')[1]!
  await owner.query(`INSERT INTO app_user (company_id, id, email, name, role_id, password_hash) VALUES ('marwa','aisha2','aisha2@marwacoast.example','Omar Farid','sales','!')`)
  const mk = (id: string, own: string, wh: string | null = null, by: string | null = null) => owner.query(`INSERT INTO deal (company_id, id, doc_no, title, customer_id, owner, created, expected_close, wh, amount, created_by) VALUES ('marwa',$1,$1,'old','c3',$2,'2026-01-01','2026-02-01',$3,5,$4)`, [id, own, wh, by])
  await mk('old1', 'Aisha', 'WH-SHJ'); await mk('old2', 'Omar'); await mk('old3', 'Rohan Das', null, U.bilal); await mk('old4', 'sara khalil'); await mk('old5', 'Unassigned')
  await owner.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, owner, rel_kind, rel_id, created) VALUES ('marwa','olda','olda','Task','x','2026-01-01','Rohan Das','deal','old1','2026-01-01')`)
  await owner.query(`-- ${sql}`)
  const r = Object.fromEntries((await owner.query(`SELECT id, owner, owner_id, owner_before, branch_id FROM deal WHERE id LIKE 'old%'`)).rows.map(x => [x.id, [x.owner, x.owner_id, x.owner_before, x.branch_id]]))
  assert.deepEqual(r.old1, ['Aisha Karim', 'aisha', 'Aisha', 'BR-SHJ'])
  assert.deepEqual(r.old2, ['Omar', null, null, null], 'two users are called Omar')
  assert.deepEqual(r.old3, ['Rohan Das', null, null, 'BR-DXB'], 'the branch of the user who recorded it')
  assert.deepEqual(r.old4, ['Sara Khalil', U.sara, 'sara khalil', 'BR-SHJ'])
  assert.deepEqual(r.old5, ['Unassigned', null, null, null])
  assert.equal((await owner.query(`SELECT branch_id FROM crm_activity WHERE id='olda'`)).rows[0].branch_id, 'BR-SHJ')
  // matched by hand, by someone who sees every record
  assert.equal(await code(req('GET', '/api/crm-setup/unmatched', 'aisha')), 403)
  const un = await ok(req('GET', '/api/crm-setup/unmatched', 'layla')); const rohan = un.find((x: any) => x.owner === 'Rohan Das'); assert.ok(rohan.deals >= 1 && rohan.activities >= 1)
  assert.equal(await code(req('POST', '/api/crm-setup/match-owner', 'huda', { owner: 'Rohan Das', userId: U.bilal })), 403)
  const m = await ok(req('POST', '/api/crm-setup/match-owner', 'layla', { owner: 'Rohan Das', userId: U.bilal })); assert.ok(m.records >= 2)
  assert.equal(await code(req('POST', '/api/crm-setup/match-owner', 'layla', { owner: 'Rohan Das', userId: U.bilal })), 409)
  assert.ok((await ids('/api/deals', 'bilal')).includes('old3'))
})

test('the role keeps its setting when a save does not name it, and finance, stores and HR are as before', async () => {
  const r = (await ok(req('GET', '/api/roles', 'layla'))).find((x: any) => x.id === 'rep'); assert.equal(r.crmScope, 'own')
  await ok(req('PUT', '/api/roles/rep', 'layla', { name: r.name, perms: r.perms }))
  assert.equal((await ok(req('GET', '/api/auth/me', 'sara'))).user.crmScope, 'own'); assert.equal((await ok(req('GET', '/api/auth/me', 'aisha'))).user.crmScope, 'all')
  assert.equal(await code(req('GET', '/api/leads', 'arjun')), 200); assert.equal(await code(req('GET', '/api/leads', 'yousuf')), 403); assert.equal(await code(req('GET', '/api/leads', 'mariam')), 403)
  assert.equal(await code(req('GET', '/api/crm-setup', 'mariam')), 403)
})
