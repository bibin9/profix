import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Appraisals on the server (full test 9 Dec): one open cycle, weighted goals, self then manager, rating, pay rise once.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let HR = '', OWN = '', WH = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['mariam', 'layla', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  HR = c[0]!; OWN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any

let cyc = ''
test('HR starts a cycle; a second open one is refused; goals must add up to 100%', async () => {
  const c = await ok(send('/api/appraisal-cycles', { name: '2026 annual review', from: '2026-01-01', to: '2026-12-31' }, HR)); cyc = c.id
  assert.match(c.no, /^APR-/)
  assert.equal((await send('/api/appraisal-cycles', { name: 'Another', from: '2026-01-01', to: '2026-12-31' }, HR)).statusCode, 409)
  assert.equal((await send('/api/appraisals', { cycleId: cyc, empId: 'e4', reviewer: 'Layla Haddad', goals: [{ title: 'A', weight: 50 }, { title: 'B', weight: 40 }] }, HR)).statusCode, 400)
})

test('goals, self review, manager review: weighted 4.6 is Outstanding with 8% suggested; the rise is applied to basic once', async () => {
  const before = Number((await owner.query(`SELECT basic FROM employee WHERE company_id='marwa' AND id='e4'`)).rows[0].basic)
  const a = await ok(send('/api/appraisals', { cycleId: cyc, empId: 'e4', reviewer: 'Layla Haddad', goals: [{ title: 'Stock count accuracy', weight: 60 }, { title: 'Safety', weight: 40 }] }, HR))
  assert.equal(a.status, 'Goals set')
  assert.equal((await send(`/api/appraisals/${a.id}/manager`, { scores: [5, 4], note: 'x' }, OWN)).statusCode, 409) // self first
  assert.equal((await ok(send(`/api/appraisals/${a.id}/self`, { scores: [4, 4], note: 'Good year' }, HR))).status, 'Manager review')
  assert.equal((await send(`/api/appraisals/${a.id}/manager`, { scores: [5, 4], note: '' }, OWN)).statusCode, 400) // a comment is needed
  const m = await ok(send(`/api/appraisals/${a.id}/manager`, { scores: [5, 4], note: 'Counts spot on; keep the aisles clear.' }, OWN))
  assert.equal(Number(m.score), 4.6); assert.equal(m.rating, 'Outstanding'); assert.equal(Number(m.increment), 8)
  await ok(send(`/api/appraisals/${a.id}/increment`, { pct: 8 }, HR))
  assert.equal(Number((await owner.query(`SELECT basic FROM employee WHERE company_id='marwa' AND id='e4'`)).rows[0].basic), Math.round(before * 108) / 100)
  assert.equal((await send(`/api/appraisals/${a.id}/increment`, { pct: 8 }, HR)).statusCode, 409)
})

test('nobody completes their own review; a cycle closes only when every review is complete; HR only', async () => {
  const own = await ok(send('/api/appraisals', { cycleId: cyc, empId: 'e6', reviewer: 'Layla Haddad', goals: [{ title: 'HR admin', weight: 100 }] }, HR))
  await ok(send(`/api/appraisals/${own.id}/self`, { scores: [4] }, HR))
  assert.equal((await send(`/api/appraisals/${own.id}/manager`, { scores: [4], note: 'Fine' }, HR)).statusCode, 403)
  assert.equal((await send(`/api/appraisal-cycles/${cyc}/close`, {}, HR)).statusCode, 409)
  await ok(send(`/api/appraisals/${own.id}/manager`, { scores: [4], note: 'Fine' }, OWN))
  for (const c of [WH, SAL]) {
    assert.equal((await get('/api/appraisals', c)).statusCode, 403)
    assert.equal((await send('/api/appraisal-cycles', { name: 'x', from: '2027-01-01', to: '2027-12-31' }, c)).statusCode, 403)
  }
  assert.equal((await ok(send(`/api/appraisal-cycles/${cyc}/close`, {}, HR))).status, 'Closed')
  const list = await ok(get('/api/appraisals', HR))
  assert.equal(list.cycles[0].status, 'Closed'); assert.equal(list.appraisals.length, 2)
})

test('the employee scores themselves on their own sign-in, sees only their own review, and reads the result (QAF-103)', async () => {
  const c = await ok(send('/api/appraisal-cycles', { name: '2027 annual review', from: '2027-01-01', to: '2027-12-31' }, HR))
  const uid = (await owner.query(`SELECT id FROM app_user WHERE company_id='marwa' AND name='Aisha Karim'`)).rows[0].id
  await owner.query(`UPDATE employee SET user_id=NULL WHERE company_id='marwa' AND user_id=$1`, [uid]); await owner.query(`UPDATE employee SET user_id=$1 WHERE company_id='marwa' AND id='e4'`, [uid])
  const a = await ok(send('/api/appraisals', { cycleId: c.id, empId: 'e4', reviewer: 'Layla Haddad', goals: [{ title: 'Sales', weight: 70 }, { title: 'Collections', weight: 30 }] }, HR))
  assert.equal(a.hasLogin, true)
  const bell = async () => (await owner.query(`SELECT title FROM notification WHERE company_id='marwa' AND user_id=$1 AND event='hr.appraisal' ORDER BY id`, [uid])).rows.map(r => r.title).sort()
  assert.deepEqual(await bell(), ['Your self review is waiting'])
  assert.deepEqual(await ok(get('/api/my-appraisals', WH)), [])
  const mine = (await ok(get('/api/my-appraisals', SAL))).find((x: { id: string }) => x.id === a.id)
  assert.equal(mine.status, 'Goals set'); assert.equal(mine.open, true)
  assert.equal((await send(`/api/my-appraisals/${a.id}/self`, { scores: [5, 4] }, WH)).statusCode, 404)
  assert.equal((await send(`/api/my-appraisals/${a.id}/self`, { scores: [5] }, SAL)).statusCode, 400)
  assert.equal((await ok(send(`/api/my-appraisals/${a.id}/self`, { scores: [5, 4], note: 'Hit target' }, SAL))).status, 'Manager review')
  assert.equal((await send(`/api/my-appraisals/${a.id}/self`, { scores: [5, 5] }, SAL)).statusCode, 409)
  assert.equal((await send(`/api/appraisals/${a.id}/manager`, { scores: [5, 5], note: 'x' }, SAL)).statusCode, 403)
  await ok(send(`/api/appraisals/${a.id}/manager`, { scores: [4, 4], note: 'Good, chase older invoices.' }, OWN))
  const done = (await ok(get('/api/my-appraisals', SAL))).find((x: { id: string }) => x.id === a.id)
  assert.equal(Number(done.score), 4); assert.equal(done.managerNote, 'Good, chase older invoices.')
  assert.equal(done.basic, undefined); assert.equal(done.increment, undefined, 'pay is not told here')
  assert.equal((await bell()).length, 2)
})
