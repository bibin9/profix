import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Audit OBS-002 (24 Dec): Fill from punching machine marks everyone checked in at the site. Someone who checked in by phone
   is marked too, once, and the sheet says so; only a punch on the machine reads as from the machine. The day's hours then go
   on the project's timesheet once each. HR (Mariam) fills and submits, Finance (Arjun) approves; Sales (Aisha) has no sheet. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.use.browserName ?? 'chromium'}.png` }) } }
const signIn = async (page: Page, who: string) => { await page.context().clearCookies(); const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.status(), await r.text()).toBe(200) }
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post(url, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.status(), `${url} ${await r.text()}`).toBe(200); return r.json() }
const get = async (page: Page, url: string) => { const r = await page.request.get(url); expect(r.status(), url).toBe(200); return r.json() }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())

test('one punched and one checked in by phone: both marked once, each with where it came from, then on the timesheet once', async ({ page }) => {
  await signIn(page, 'layla')
  const branches = (await get(page, '/api/branches')) as { branches?: { id: string }[] } & { id: string }[]
  const cust = (await get(page, '/api/projects')).customers[0].id as string, branch = (branches.branches ?? branches)[0]!.id
  const project = (await post(page, '/api/projects', { name: 'Shop refit, Deira', customerId: cust, branchId: branch, start: today, end: today, billing: 'time', rate: 120 })).id as string
  await signIn(page, 'mariam')
  const staff = (await get(page, '/api/checkins')).staff as { id: string; name: string; actions: string[] }[]
  const [a, b] = staff.filter(s => s.actions.includes('in'))
  const dev = (await post(page, '/api/punch-devices', { name: 'Site gate', model: 'ZKTeco MB20 (4G, site)', serial: 'QAOBS2', projectId: project })).id
  expect((await page.request.put(`/api/employees/${a!.id}/punch-id`, { data: { value: '7071' }, headers: { 'x-requested-with': 'profix' } })).status()).toBe(200)
  await post(page, '/api/punch-imports', { deviceId: dev, text: `  7071\t${today} 08:01:10\t0\t1\t0\t0\n  7071\t${today} 18:30:05\t1\t1\t0\t0\n`, file: 'QAOBS2_attlog.dat' })
  await post(page, '/api/checkins', { empId: b!.id, time: '08:05', source: 'Mobile', projectId: project })
  const sheet = (await post(page, '/api/musters', { projectId: project, date: today })) as { id: string; no: string }

  await page.goto('/#/hr/muster')
  const fill = page.locator('[data-testid$="-fill"]'); await expect(fill).toHaveAttribute('title', '2 people checked in at this site')
  await fill.click()
  await expect(page.locator('.toast').last()).toContainText('by phone')
  await shot(page, 'obs002-filled')
  const read = async () => (await get(page, `/api/musters?date=${today}`)).sheets.find((s: { id: string }) => s.id === sheet.id) as { status: string; lines: { empId: string; mark: string; ot: number; hours: number; fromDevice: boolean; punch: string }[] }
  let s = await read(); const line = (id: string) => s.lines.find(l => l.empId === id)!
  expect(s.lines).toHaveLength(2)
  expect(line(a!.id)).toMatchObject({ mark: 'P', fromDevice: true, punch: '08:01 – 18:30' }); expect(line(a!.id).ot).toBeGreaterThan(0)
  expect(line(b!.id)).toMatchObject({ mark: 'P', ot: 0, fromDevice: false, punch: '08:05 (by phone)' })
  // the fingerprint mark is only on the machine's punch
  await expect(page.locator('td', { hasText: '08:05 (by phone)' }).locator('svg')).toHaveCount(0); await expect(page.locator('td', { hasText: '08:01 – 18:30' }).locator('svg')).toHaveCount(1)
  // filled again: the same two people
  await fill.click(); await expect.poll(async () => (await read()).lines.length).toBe(2)
  const tid = (await fill.getAttribute('data-testid'))!.replace(/-fill$/, '')
  await page.getByTestId(`${tid}-submit`).click(); await expect(fill, 'a submitted sheet is not filled again').toHaveCount(0)

  await signIn(page, 'arjun'); await page.goto('/#/hr/muster'); await page.reload()
  await page.getByTestId(`${tid}-approve`).click(); await expect(page.getByTestId(`${tid}-approve`)).toHaveCount(0)
  s = await read(); expect(s.status).toBe('Approved'); await shot(page, 'obs002-approved')
  await signIn(page, 'layla')
  const time = ((await get(page, '/api/projects')).entries as { projectId: string; empId: string; hours: number }[]).filter(e => e.projectId === project)
  expect(time.map(e => e.empId).sort(), 'once each on the timesheet').toEqual([a!.id, b!.id].sort())
  expect(time.reduce((n, e) => n + Number(e.hours), 0)).toBeCloseTo(s.lines.reduce((n, l) => n + l.hours, 0), 2)
  await signIn(page, 'aisha'); expect((await page.request.post(`/api/musters/${sheet.id}/fill`, { data: {}, headers: { 'x-requested-with': 'profix' } })).status(), 'Sales').toBe(403)
})
