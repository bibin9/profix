import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* PF8-012 (QA report, Test Case 8): the Employees card said 0 beside six people. The numbers of the lists that are not part of
   the books are the same records as each list itself, by role and by branch, and nothing for a screen the role cannot open. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const get = (url: string, who: string) => app.inject({ url: `/api${url}`, headers: { cookie: C[who]! } })
const counts = async (who: string) => { const r = await get('/books/counts', who); assert.equal(r.statusCode, 200, r.body); return r.json() as Record<string, number> }
let WHO: string[] = []
before(async () => {
  ({ app, owner, teardown } = await setup())
  WHO = (await owner.query<{ e: string }>(`SELECT email AS e FROM app_user WHERE company_id='marwa' AND active AND email LIKE '%@marwacoast.example'`)).rows.map(r => r.e.split('@')[0]!)
  for (const u of WHO) C[u] = await login(app, `${u}@marwacoast.example`)
})
after(() => teardown())
/** Each number, the list it stands for, and how many records that list's answer holds. */
const LISTS: Record<string, [string, (j: Row) => number]> = {
  employees: ['/employees', j => j.rows.length], departments: ['/departments', j => j.departments.length], devices: ['/punch-devices', j => j.devices.length], leave: ['/leaves', j => j.rows.length],
  settlement: ['/gratuity', j => j.settled.length], payroll: ['/payroll', j => j.rows.length], muster: ['/musters', j => j.recent.length], 'material-request': ['/material-requests', j => j.rows.length],
  rfq: ['/rfqs', j => j.rows.length], 'letter-of-credit': ['/lcs', j => j.lcs.length], package: ['/packages', j => j.packages.length], 'pick-list': ['/pick-lists', j => j.lists.length], quality: ['/quality', j => j.inspections.length], timesheet: ['/projects', j => j.entries.length],
}
const agree = async () => {
  let checked = 0
  for (const who of WHO) {
    const n = await counts(who)
    for (const [k, [url, size]] of Object.entries(LISTS)) {
      const r = await get(url, who)
      if (r.statusCode === 403) { assert.equal(n[k], undefined, `${who} may not open ${k}`); continue }
      assert.equal(r.statusCode, 200, `${who} ${url} ${r.body}`)
      assert.equal(n[k] ?? 0, size(r.json()), `${who} ${k}`); checked++
    }
  }
  return checked
}

test('every number is the length of that person\'s own list', async () => {
  assert.ok(await agree() >= 30)
  const all = await counts('layla')
  assert.ok(all.employees! > 0 && all.departments! > 0)
})

test('a person of one branch counts that branch only, and a new or departed employee moves the number', async () => {
  const [b] = (await owner.query<{ branch_id: string; n: number }>(`SELECT branch_id, count(*)::int AS n FROM employee WHERE company_id='marwa' AND status='Active' GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)).rows
  const was = (await counts('layla')).employees!
  assert.ok(b!.n < was, 'the staff are in more than one branch')
  await owner.query(`INSERT INTO leave_request (company_id, id, doc_no, emp_id, type, from_date, to_date, days, status) SELECT company_id, 'lv-'||id, 'LV-'||emp_no, id, 'Annual', '2026-12-01', '2026-12-02', 2, 'Requested' FROM employee WHERE company_id='marwa'`)
  await owner.query(`UPDATE employee SET status='Left' WHERE company_id='marwa' AND id = (SELECT id FROM employee WHERE company_id='marwa' AND branch_id=$1 AND status='Active' LIMIT 1)`, [b!.branch_id])
  assert.equal((await counts('layla')).employees, was - 1)
  assert.ok((await counts('layla')).leave! >= was)
  await agree()
})

test('a role given screens one by one gets only the numbers of those screens', async () => {
  await owner.query(`UPDATE role SET perms='{"hr:leave":["view"],"sales:commissions":["view"]}'::jsonb WHERE company_id='marwa' AND id=(SELECT role_id FROM app_user WHERE company_id='marwa' AND email='aisha@marwacoast.example')`)
  C.aisha = await login(app, 'aisha@marwacoast.example')
  assert.deepEqual(Object.keys(await counts('aisha')).sort(), ['commissions', 'leave'])
})
