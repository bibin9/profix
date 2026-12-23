import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Recruitment on the server: an opening, applicants moved one step at a time, hiring adds an employee.
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const later = (days: number) => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }

let job = '', jobNo = '', sara = '', tom = '', omar = ''
test('HR opens a job for one accountant in Abu Dhabi and adds three applicants; an email applies once', async () => {
  const j = await ok(send('/api/job-openings', { title: 'Accountant', department: 'Finance', branchId: 'BR-AUH', positions: 1, payMin: '6000', payMax: '9000', minYears: 3, skills: ['VAT', 'Excel', ''] }, HR))
  job = j.id; jobNo = j.no
  assert.match(j.no, /^JOB-/); assert.equal(j.status, 'Open'); assert.deepEqual(j.skills, ['VAT', 'Excel']); assert.equal(j.hired, 0)
  sara = (await ok(send(`/api/job-openings/${job}/applicants`, { name: 'Sara Khan', email: 'sara@example.com', source: 'LinkedIn', years: 5, skills: ['VAT', 'Excel'], expected: '8000' }, HR))).id
  tom = (await ok(send(`/api/job-openings/${job}/applicants`, { name: 'Tom Price', phone: '+971501112233', source: 'Agency', years: 2 }, HR))).id
  omar = (await ok(send(`/api/job-openings/${job}/applicants`, { name: 'Omar Ali', email: 'omar@example.com', source: 'Referral', years: 4 }, HR))).id
  const dup = await send(`/api/job-openings/${job}/applicants`, { name: 'Sara K', email: 'SARA@example.com' }, HR)
  assert.equal(dup.statusCode, 409); assert.match(dup.json().message, /already applied/)
  assert.equal((await send(`/api/job-openings/${job}/applicants`, { name: 'No contact' }, HR)).statusCode, 400)
  assert.equal((await send(`/api/job-openings/${job}/applicants`, { name: 'Bad', email: 'not-an-email' }, HR)).statusCode, 400)
  const r = await ok(get('/api/recruitment', HR))
  assert.equal(r.applicants.filter((a: { jobId: string }) => a.jobId === job).length, 3)
})

test('steps in order only: shortlist, interview, score, offer within the range, hire', async () => {
  assert.equal((await send(`/api/applicants/${sara}/offer`, { basic: '5000', joinDate: later(30) }, HR)).statusCode, 409)
  assert.equal((await send(`/api/applicants/${sara}/interview`, { date: later(3), with: 'Layla' }, HR)).statusCode, 409) // shortlist first
  assert.equal((await ok(send(`/api/applicants/${sara}/shortlist`, {}, HR))).stage, 'Screening')
  assert.equal((await send(`/api/applicants/${sara}/shortlist`, {}, HR)).statusCode, 409)
  assert.equal((await send(`/api/applicants/${sara}/interview`, { date: later(3), with: '' }, HR)).statusCode, 400)
  const iv = await ok(send(`/api/applicants/${sara}/interview`, { date: later(3), with: 'Layla Haddad' }, HR))
  assert.equal(iv.stage, 'Interview'); assert.equal(iv.ivWith, 'Layla Haddad')
  assert.equal((await send(`/api/applicants/${sara}/offer`, { basic: '5000', joinDate: later(30) }, HR)).statusCode, 409) // score first
  assert.equal((await send(`/api/applicants/${sara}/score`, { score: 6 }, HR)).statusCode, 400)
  assert.equal((await ok(send(`/api/applicants/${sara}/score`, { score: 4, note: 'Strong on VAT' }, HR))).ivScore, 4)
  const high = await send(`/api/applicants/${sara}/offer`, { basic: '7000', housing: '2000', transport: '500', joinDate: later(30) }, HR)
  assert.equal(high.statusCode, 400); assert.match(high.json().message, /above this job's range/)
  assert.equal((await send(`/api/applicants/${sara}/offer`, { basic: '5500', joinDate: '2020-01-01' }, HR)).statusCode, 400)
  const of = await ok(send(`/api/applicants/${sara}/offer`, { basic: '5500', housing: '2000', transport: '500', joinDate: later(30) }, HR))
  assert.equal(of.stage, 'Offer'); assert.equal(of.offerBasic, '5500.00')
  // Tom moves to screening; he is still in the running when Sara is hired
  await ok(send(`/api/applicants/${tom}/shortlist`, {}, HR))
  const h = await ok(send(`/api/applicants/${sara}/hire`, {}, HR))
  assert.equal(h.stage, 'Hired'); assert.match(h.empNo, /^EMP-/)
  assert.equal((await send(`/api/applicants/${sara}/hire`, {}, HR)).statusCode, 409)
})

test('hiring the last position fills the opening and closes the others with "Position filled"; the employee has the offered pay', async () => {
  const r = await ok(get('/api/recruitment', HR))
  const j = r.openings.find((x: { id: string }) => x.id === job)
  assert.equal(j.status, 'Filled'); assert.equal(j.hired, 1)
  const st = Object.fromEntries(r.applicants.filter((a: { jobId: string }) => a.jobId === job).map((a: { id: string; stage: string; rejectReason: string | null }) => [a.id, `${a.stage}${a.rejectReason ? `: ${a.rejectReason}` : ''}`]))
  assert.deepEqual(st, { [sara]: 'Hired', [tom]: 'Rejected: Position filled', [omar]: 'Rejected: Position filled' })
  const emps = (await ok(get('/api/employees?status=all', HR))).rows as { name: string; basic: string; branchId: string; designation: string; department: string; joinDate: string }[]
  const e = emps.find(x => x.name === 'Sara Khan')!
  assert.equal(e.basic, '5500.00'); assert.equal(e.branchId, 'BR-AUH'); assert.equal(e.designation, 'Accountant'); assert.equal(e.department, 'Finance')
  // a filled opening takes no more applicants and cannot be reopened
  assert.equal((await send(`/api/job-openings/${job}/applicants`, { name: 'Late', email: 'late@example.com' }, HR)).statusCode, 409)
  assert.equal((await send(`/api/job-openings/${job}/status`, { status: 'Open' }, HR)).statusCode, 409)
  assert.ok(jobNo)
})

test('on hold, reopen, close; reject needs a reason; filled only when everyone is hired', async () => {
  const j = await ok(send('/api/job-openings', { title: 'Storekeeper', department: 'Warehouse', branchId: 'BR-SHJ', positions: 2, payMin: '3000', payMax: '4500' }, OWN))
  assert.equal((await send(`/api/job-openings/${j.id}/status`, { status: 'Filled' }, HR)).statusCode, 400)
  assert.equal((await ok(send(`/api/job-openings/${j.id}/status`, { status: 'On hold' }, HR))).status, 'On hold')
  assert.equal((await send(`/api/job-openings/${j.id}/applicants`, { name: 'A', phone: '0501234567' }, HR)).statusCode, 409)
  assert.equal((await ok(send(`/api/job-openings/${j.id}/status`, { status: 'Open' }, HR))).status, 'Open')
  const a = await ok(send(`/api/job-openings/${j.id}/applicants`, { name: 'Ali', phone: '+971500000001', source: 'Walk-in' }, HR))
  assert.equal((await send(`/api/applicants/${a.id}/reject`, { reason: '' }, HR)).statusCode, 400)
  const r = await ok(send(`/api/applicants/${a.id}/reject`, { reason: 'No forklift licence' }, HR))
  assert.equal(r.stage, 'Rejected'); assert.equal(r.rejectReason, 'No forklift licence')
  assert.equal((await send(`/api/applicants/${a.id}/shortlist`, {}, HR)).statusCode, 409)
  assert.equal((await ok(send(`/api/job-openings/${j.id}/status`, { status: 'Closed' }, HR))).status, 'Closed')
})

test('checks: title, branch, a pay range; only HR (and the owner) recruit; sales and the warehouse see nothing', async () => {
  const b = { title: 'Driver', branchId: 'BR-DXB', positions: 1, payMin: '2000', payMax: '3000' }
  assert.equal((await send('/api/job-openings', { ...b, title: '' }, HR)).statusCode, 400)
  assert.equal((await send('/api/job-openings', { ...b, payMin: '4000' }, HR)).statusCode, 400)
  assert.equal((await send('/api/job-openings', { ...b, payMax: '0', payMin: '0' }, HR)).statusCode, 400)
  assert.equal((await send('/api/job-openings', { ...b, positions: 0 }, HR)).statusCode, 400)
  for (const who of [FIN, SAL, WH]) assert.equal((await send('/api/job-openings', b, who)).statusCode, 403)
  for (const who of [SAL, WH]) assert.equal((await get('/api/recruitment', who)).statusCode, 403)
})
