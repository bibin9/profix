// UAE gratuity rule (Federal Decree-Law 33 of 2021, Article 51), confirmed by the owner on 9 Dec: basic wage, 21 days a
// year for the first 5 years and 30 after, parts of a year in proportion after a full year, unpaid days left out of the
// service, capped at 2 years' basic, a day's wage = basic / 30. Expected amounts are worked by hand in the comments.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { gratuityOf } from '../src/routes/hr.js'

test('the rule in exact decimals', () => {
  // 7 full years at 10,000: (5 × 21 + 2 × 30) = 165 days × 333.33… = 55,000.00
  assert.equal(gratuityOf('10000', '2019-01-01', '2026-01-01').amount.toFixed(2), '55000.00')
  // 1 year and 181 of 365 days at 10,000: 21 × (1 + 181/365) × 10000 / 30 = 3,822,000 / 365 = 10,471.2328… → 10,471.23
  assert.equal(gratuityOf('10000', '2024-01-01', '2025-07-01').amount.toFixed(2), '10471.23')
  // under a year: nothing
  assert.equal(gratuityOf('10000', '2025-01-02', '2026-01-01').amount.toFixed(2), '0.00')
  // capped at 2 years' basic: 30 years at 1,000 would be 855 days = 28,500; the cap is 24,000
  assert.equal(gratuityOf('1000', '1996-01-01', '2026-01-01').amount.toFixed(2), '24000.00')
})

test('days of absence without pay are left out of the service', () => {
  // 7 years less 73 unpaid days = 6.8 years: (105 + 1.8 × 30) = 159 days × 10000 / 30 = 53,000.00
  const g = gratuityOf('10000', '2019-01-01', '2026-01-01', 73)
  assert.equal(g.amount.toFixed(2), '53000.00')
  assert.equal(g.years.toFixed(2), '6.80')
  assert.match(g.text, /less 73 unpaid days/)
  // exactly one calendar year with 10 unpaid days is under a year of service: nothing yet
  assert.equal(gratuityOf('10000', '2025-01-01', '2026-01-01', 10).amount.toFixed(2), '0.00')
  // half days count: 3 years less 36.5 days = 2.9 years: 21 × 2.9 × 100 = 6,090.00
  assert.equal(gratuityOf('3000', '2023-01-01', '2026-01-01', '36.5').amount.toFixed(2), '6090.00')
})

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  HR = await login(app, 'mariam@marwacoast.example')
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const put = (url: string, payload: object, cookie: string) => app.inject({ method: 'PUT', url, payload, headers: { cookie } })

test('screens: absences entered in attendance lower the gratuity on the report, the employee and the settlement quote', async () => {
  const row = async () => (await get('/api/gratuity', HR)).json().rows.find((r: { empId: string }) => r.empId === 'e2')
  const before = await row()
  assert.ok(before, 'e2 is on the gratuity report')
  assert.ok(Number(before.years) >= 1, `e2 has ${before.years} years`)
  const emp = (await owner.query(`SELECT basic::text, to_char(join_date,'YYYY-MM-DD') AS j FROM employee WHERE company_id='marwa' AND id='e2'`)).rows[0]
  const prior = (await owner.query(`SELECT COALESCE(sum(absent),0)::text AS n FROM attendance WHERE company_id='marwa' AND emp_id='e2'`)).rows[0].n
  const month = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 7)
  const r = await put(`/api/attendance/e2/${month}`, { absent: 5, late: 0, otHours: 0 }, HR)
  assert.equal(r.statusCode, 200, r.body)
  const after = await row()
  const today = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10)
  const all = (await owner.query(`SELECT COALESCE(sum(absent),0)::text AS n FROM attendance WHERE company_id='marwa' AND emp_id='e2'`)).rows[0].n
  const leave = Number((await owner.query(`SELECT count(*) AS n FROM leave_request WHERE company_id='marwa' AND emp_id='e2' AND type='Unpaid' AND status='Approved'`)).rows[0].n)
  if (!leave) assert.equal(after.amount, gratuityOf(emp.basic, emp.j, today, all).amount.toFixed(2))
  assert.ok(Number(after.amount) < Number(before.amount), `${before.amount} → ${after.amount} (unpaid days ${prior} → ${all})`)
  assert.match(after.service, /unpaid day/)
  const quote = (await get(`/api/employees/e2/settlement?lastDay=${today}`, HR)).json()
  assert.equal(quote.gratuity, after.amount, 'the settlement quote uses the same service')
  const emp2 = (await get('/api/employees/e2', HR)).json()
  assert.equal(emp2.gratuity.amount, after.amount, 'the employee page too')
})
