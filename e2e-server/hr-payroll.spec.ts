import { test, expect, type Page } from '@playwright/test'

/* Functionality list, item 7: employees, documents, attendance, leave, payroll with the WPS salary file, gratuity and
   the final settlement on the server. HR prepares; Finance approves and pays; other roles have no HR screens. */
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
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), M = T.slice(0, 7)
/** Monday-to-Friday dates of this month, from the 1st. */
const weekdays = (k: number) => { const out: string[] = []; for (let d = new Date(`${M}-01T00:00:00Z`); out.length < k; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); return out }
const days = weekdays(12)

test('employees: HR adds a new accountant with the WPS details; Finance pays a salary advance from the same screen; the warehouse has no HR screens', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/employees')
  await expect(page.getByTestId('emp-list')).toContainText('Sanjay Pillai')
  await expect(page.getByTestId('emp-list')).toContainText('Visa in') // his visa runs out soon
  await page.getByTestId('emp-new').click()
  await page.getByTestId('emp-name').fill('Fatima Noor')
  await page.getByTestId('emp-nationality').fill('Pakistani')
  await page.getByTestId('emp-department').selectOption({ label: '+ New department…' }); await page.getByTestId('dept-new-name').fill('Finance'); await page.getByTestId('dept-new-save').click(); await expect(page.getByTestId('emp-department')).toHaveValue('Finance')
  await page.getByTestId('emp-designation').fill('Accountant')
  await page.getByTestId('emp-branch').selectOption('BR-AUH')
  await page.getByTestId('emp-join').fill(`${M}-01`)
  await page.getByTestId('emp-basic').fill('4500')
  await page.getByTestId('emp-housing').fill('1500')
  await page.getByTestId('emp-transport').fill('500')
  await page.getByTestId('emp-leave').fill('0')
  await page.getByTestId('emp-visa').fill('2027-10-01')
  await page.getByTestId('emp-eid-expiry').fill('2027-10-01')
  await page.getByTestId('emp-passport-expiry').fill('2030-10-01')
  await page.getByTestId('emp-labour').fill('10000000000099')
  await page.getByTestId('emp-bank').fill('ADCB')
  await page.getByTestId('emp-iban').fill('AE02 0030 0000 0012 3456 789')
  await expect(page.getByTestId('emp-total')).toHaveText('AED 6,500.00')
  await shot(page, '490-hr-new-employee')
  await page.getByTestId('emp-save').click()
  await okToast(page, 'Fatima Noor added as EMP-007')
  await expect(page.getByTestId('emp-panel')).toContainText('Accountant')
  await expect(page.getByTestId('emp-edit')).toBeVisible()
  await expect(page.getByTestId('emp-advance-open')).toHaveCount(0) // HR does not pay money out
  await expect(page.getByTestId('emp-settle-open')).toHaveCount(0)
  await shot(page, '491-hr-employee-added')

  // Finance gives Sanjay an advance from his panel
  await signIn(page, 'arjun')
  await page.goto('/#/hr/employees')
  await expect(page.getByTestId('emp-new')).toHaveCount(0)
  await page.getByTestId('emp-list').getByText('EMP-004', { exact: true }).click()
  await page.getByTestId('emp-advance-open').click()
  await page.getByTestId('adv-amount').fill('1500')
  await page.getByTestId('adv-note').fill('Family emergency')
  await page.getByTestId('adv-save').click()
  await okToast(page, /Advance ADV-.* paid\. Sanjay Pillai now owes AED 1,500\.00/)
  await expect(page.getByTestId('adv-form')).toHaveCount(0)
  await expect(page.getByTestId('emp-advance')).toContainText('1,500.00')
  await shot(page, '492-hr-advance-by-finance')

  await signIn(page, 'yousuf')
  await page.goto('/#/hr/employees')
  await expect(page.getByText('No access')).toBeVisible()
  expect((await page.request.get('/api/employees')).status()).toBe(403)
  await shot(page, '493-hr-warehouse-no-access')
})

test('leave and attendance: HR books leave and approves it; her own leave waits for someone else; absence and overtime are entered for the month', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/leave')
  await page.getByTestId('lv-new').click()
  await page.getByTestId('lv-emp').selectOption({ label: 'EMP-004 · Sanjay Pillai' })
  await page.getByTestId('lv-from').fill(days[2]!)
  await page.getByTestId('lv-to').fill(days[3]!)
  await page.getByTestId('lv-note').fill('Visa renewal trip')
  await shot(page, '494-hr-leave-request')
  await page.getByTestId('lv-save').click()
  await okToast(page, /LV-.*: 2 working days of annual leave requested for Sanjay Pillai/)
  await page.getByTestId('lv-approve').click()
  await okToast(page, /LV-.* approved/)
  await expect(page.getByTestId('lv-approve')).toHaveCount(0)
  await expect(page.getByTestId('lv-reject')).toHaveCount(0)
  await expect(page.getByTestId('lv-panel')).toContainText('8 days left')
  await shot(page, '495-hr-leave-approved')

  // her own sick leave: no approve button for her; the Owner approves
  await page.getByTestId('lv-new').click()
  await page.getByTestId('lv-emp').selectOption({ label: 'EMP-006 · Mariam Saeed' })
  await page.getByTestId('lv-type').selectOption('Sick')
  await expect(page.getByTestId('lv-save')).toBeDisabled() // the certificate is needed
  await page.getByTestId('lv-from').fill(days[5]!)
  await page.getByTestId('lv-to').fill(days[5]!)
  await page.getByTestId('lv-note').fill('Clinic certificate 4471')
  await page.getByTestId('lv-save').click()
  await okToast(page, /sick leave requested for Mariam Saeed/)
  await expect(page.getByTestId('lv-own')).toBeVisible()
  await expect(page.getByTestId('lv-approve')).toHaveCount(0)
  await shot(page, '496-hr-own-leave-waits')
  await signIn(page, 'layla')
  await page.goto('/#/hr/leave')
  await page.getByTestId('lv-list').getByRole('cell', { name: 'Mariam Saeed' }).first().click()
  await page.getByTestId('lv-approve').click()
  await okToast(page, /approved/)

  // attendance: two days absent and six hours overtime for Sanjay
  await signIn(page, 'mariam')
  await page.goto('/#/hr/attendance')
  await page.getByTestId('att-absent-EMP-004').fill('2')
  await page.getByTestId('att-otHours-EMP-004').fill('6')
  await page.getByTestId('att-save-EMP-004').click()
  await okToast(page, 'Attendance saved for Sanjay Pillai')
  await expect(page.getByTestId('att-save-EMP-004')).toHaveCount(0) // nothing left to save
  await expect(page.getByTestId('att-table').locator('tr', { hasText: 'Sanjay Pillai' })).toContainText('2') // leave days shown
  await shot(page, '497-hr-attendance')
})

test('payroll: HR prepares the month; Finance approves it, pays salaries by WPS and downloads the salary file; each button goes once its step is done', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/payroll')
  await page.getByTestId('pr-new').click()
  await okToast(page, /PR-.* prepared for .*: 7 employees/)
  await expect(page.getByTestId('pr-new')).toHaveCount(0)
  await expect(page.getByTestId('pr-approve')).toHaveCount(0) // she prepared it; Finance approves
  await expect(page.getByTestId('pr-waiting')).toBeVisible()
  const run = (await apiGet<{ rows: Row[] }>(page, '/payroll')).rows[0]!
  const detail = await apiGet<Row>(page, `/payroll/${run.id}`)
  const s = detail.lines.find((l: Row) => l.empNo === 'EMP-004')
  expect(Number(s.unpaidDays)).toBe(2); expect(Number(s.advanceDeduction)).toBe(1000); expect(Number(s.overtime)).toBeCloseTo(2800 / 30 / 8 * 1.25 * 6, 2)
  await expect(page.getByTestId('pr-lines')).toContainText('Fatima Noor')
  await shot(page, '498-hr-payroll-prepared')

  await signIn(page, 'arjun')
  await page.goto('/#/hr/payroll')
  await expect(page.getByTestId('pr-new')).toHaveCount(0)
  await page.getByTestId('pr-list').getByText(run.docNo, { exact: true }).click()
  await expect(page.getByTestId('pr-recalc')).toHaveCount(0)
  await page.getByTestId('pr-approve').click()
  await okToast(page, `${run.docNo} approved`)
  await expect(page.getByTestId('pr-approve')).toHaveCount(0)
  await expect(page.getByTestId('pr-pay')).toBeVisible()
  await shot(page, '499-hr-payroll-approved')
  await page.getByTestId('pr-pay').click()
  await okToast(page, `${run.docNo} paid`)
  await expect(page.getByTestId('pr-pay')).toHaveCount(0)
  await expect(page.getByTestId('pr-panel')).toContainText('paid')
  const download = page.waitForEvent('download')
  await page.getByTestId('pr-sif').click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`${run.docNo}-${M}.sif`)
  const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8')
  expect(text.trim().split('\n').filter(l => l.startsWith('EDR,')).length).toBe(7)
  expect(text).toContain(`,${run.docNo}`)
  await okToast(page, 'downloaded')
  await shot(page, '500-hr-payroll-paid-sif')
  const j = await apiGet<Row[]>(page, `/journals?sourceId=${run.id}&limit=500`)
  expect(new Set(j.map(l => l.docNo ?? l.journalNo)).size).toBe(2) // the approval and the payment

  // attendance for the month is now locked
  await signIn(page, 'mariam')
  await page.goto('/#/hr/attendance')
  await expect(page.getByTestId('att-locked')).toBeVisible()
  await expect(page.getByTestId('att-absent-EMP-004')).toHaveCount(0)
  await shot(page, '501-hr-attendance-locked')
})

test('gratuity and final settlement: the report shows what each person has earned; Finance settles Sanjay with gratuity and leave pay, less the advance left; HR cannot settle', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/gratuity')
  await expect(page.getByTestId('gr-table')).toContainText('Rashid Al Mansoori')
  await expect(page.getByTestId('gr-settle-EMP-004')).toHaveCount(0)
  await shot(page, '502-hr-gratuity-hr-view')

  await signIn(page, 'arjun')
  await page.goto('/#/hr/gratuity')
  await page.getByTestId('gr-settle-EMP-004').click()
  await expect(page.getByTestId('fs-quote')).toContainText('Less salary advance')
  const q = await apiGet<Row>(page, `/employees/e4/settlement?lastDay=${T}`)
  expect(Number(q.advance)).toBe(500); expect(Number(q.leaveDays)).toBe(8)
  await expect(page.getByTestId('fs-net')).toHaveText(`AED ${Number(q.net).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
  await shot(page, '503-hr-final-settlement-quote')
  await page.getByTestId('fs-save').click()
  await okToast(page, /Final settlement FS-.* paid to Sanjay Pillai/)
  await expect(page.getByTestId('gr-settle-EMP-004')).toHaveCount(0)
  await expect(page.getByTestId('gr-settled')).toContainText('Sanjay Pillai')
  await shot(page, '504-hr-settled')

  await page.goto('/#/hr/employees')
  await page.getByTestId('emp-tab-Left').click()
  await page.getByTestId('emp-list').getByText('EMP-004', { exact: true }).click()
  await expect(page.getByTestId('emp-settlement')).toContainText('Final settlement FS-')
  await expect(page.getByTestId('emp-advance-open')).toHaveCount(0)
  await expect(page.getByTestId('emp-settle-open')).toHaveCount(0)
  await shot(page, '505-hr-employee-left')
})
