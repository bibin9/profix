import { test, expect, type Page } from '@playwright/test'

/* UAE gratuity rule (Article 51, owner's choice 9 Dec): days absent without pay are left out of the service. HR enters
   absences; the gratuity report shows the service "less N unpaid days" and a lower amount; Finance's settlement quote
   uses the same figure. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = { empId: string; empNo: string; name: string; service: string; amount: string }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const aed = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

test('HR: absences without pay lower the gratuity; the report says so; Finance\'s settlement quote shows the same amount', async ({ page }) => {
  await signIn(page, 'mariam')
  const rows = async () => (await (await page.request.get('/api/gratuity')).json()).rows as Row[]
  const e = (await rows()).find(r => Number(r.amount) > 0 && !/unpaid/.test(r.service))!
  expect(e, 'an employee with gratuity and no unpaid days').toBeTruthy()
  // HR records 10 days absent without leave in an earlier month that has no payroll yet
  const month = `${Number(T.slice(0, 4)) - 1}-06`
  const r = await page.request.put(`/api/attendance/${e.empId}/${month}`, { data: { absent: 10, late: 0, otHours: 0 } })
  expect(r.status(), await r.text()).toBe(200)
  const after = (await rows()).find(x => x.empId === e.empId)!
  expect(Number(after.amount)).toBeLessThan(Number(e.amount))
  expect(after.service).toContain('less 10 unpaid days')
  await page.goto('/#/hr/gratuity')
  const row = page.getByTestId('gr-table').getByRole('row', { name: new RegExp(e.name) })
  await expect(row).toContainText('less 10 unpaid days')
  await expect(row).toContainText(aed(after.amount))
  await shot(page, 'grat-01-hr-report-less-unpaid-days')

  await signIn(page, 'arjun')
  await page.goto('/#/hr/gratuity')
  await page.getByTestId(`gr-settle-${e.empNo}`).click()
  await expect(page.getByTestId('fs-quote')).toContainText(aed(after.amount))
  await shot(page, 'grat-02-finance-settlement-quote')
})
