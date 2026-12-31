import { test, expect, type Page } from '@playwright/test'

/* 29 Dec, "reuse the same master data": one Department master, and cost centres that are departments and projects, not
   branches. As HR, the Owner, Finance, Sales and the warehouse; on a desktop, a phone and in Arabic. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const enter = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
}
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => { await enter(page, who, lang); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json()
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.reload() }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 }), desk = (page: Page) => page.setViewportSize({ width: 1440, height: 900 })
const row = (page: Page, id: string, name: string) => page.getByTestId(id).locator('tbody tr', { hasText: name })
test.describe.configure({ mode: 'serial' })

test('HR adds a department in a popup and gives it a new name', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/departments')
  await expect(page.getByRole('row', { name: /Warehouse/ }).first()).toContainText('Warehouse'); await shot(page, 'dc-01-departments'); await fits(page)
  await page.getByTestId('dept-new').click(); await page.getByTestId('dept-new-name').fill('Customer Care'); await shot(page, 'dc-02-new-department')
  await page.getByTestId('dept-new-save').click(); await expect(page.getByTestId('dept-pop')).toHaveCount(0)
  await page.getByTestId('dept-Customer-Care-edit').click(); await expect(page.getByTestId('dept-delete')).toBeVisible() // nothing uses it
  await page.getByTestId('dept-name').fill('Client Care'); await page.getByTestId('dept-save').click()
  await expect(page.getByTestId('dept-Client-Care-edit')).toBeVisible()
  await page.getByTestId('dept-Warehouse-edit').click(); await expect(page.getByTestId('dept-delete')).toHaveCount(0); await expect(page.getByTestId('dept-active')).toBeDisabled(); await shot(page, 'dc-03-edit-department')
  await phone(page); await fits(page); await shot(page, 'dc-04-phone-edit'); await page.getByRole('button', { name: 'Cancel' }).click(); await fits(page); await shot(page, 'dc-05-phone-departments')
})
test('On an employee: + New keeps what is typed, and the new one is selected', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/employees'); await page.getByTestId('emp-new').click()
  await page.getByTestId('emp-name').fill('Noora Hamad')
  const names = await page.getByTestId('emp-department').locator('option').allInnerTexts(); expect(names).toContain('Client Care'); expect(names).not.toContain('Customer Care')
  await page.getByTestId('emp-department').selectOption({ label: '+ New department…' })
  await page.getByTestId('dept-new-name').fill('Fleet'); await shot(page, 'dc-06-new-from-employee'); await page.getByTestId('dept-new-save').click()
  await expect(page.getByTestId('emp-department')).toHaveValue('Fleet'); await expect(page.getByTestId('emp-name')).toHaveValue('Noora Hamad')
  await page.getByTestId('emp-cost-centre').scrollIntoViewIfNeeded(); await shot(page, 'dc-07-employee-department'); await fits(page)
  await phone(page); await page.getByTestId('emp-department').scrollIntoViewIfNeeded(); await fits(page); await shot(page, 'dc-08-phone-employee')
})
test('The same list on a job opening', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/recruitment')
  await page.getByRole('button', { name: /New job|New opening|Open a job|New vacancy/ }).first().click()
  expect(await page.getByTestId('rec-job-dept').locator('option').allInnerTexts()).toEqual(expect.arrayContaining(['Client Care', 'Fleet', '+ New department…'])); await shot(page, 'dc-09-job-opening')
})
test('Sales and the warehouse do not open Departments', async ({ page }) => {
  for (const who of ['aisha', 'yousuf']) { await signIn(page, who); expect((await page.request.get('/api/departments')).status()).toBe(403); await go(page, 'hr/departments'); await expect(page.getByTestId('dept-new')).toHaveCount(0) }
})
test('Finance: an expense for a department at a branch shows under each; the views add up to one total', async ({ page }) => {
  await signIn(page, 'arjun')
  await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'DC-1', branchId: 'BR-SHJ', costCentre: 'WAREHOUSE', lines: [{ account: '6100', description: 'Racks hire', unitPrice: 700 }] })
  await go(page, 'finance/cost-centres')
  const t = page.getByTestId('cc-table'), total = async () => (await t.locator('tbody tr').last().innerText()).trim().split(/\s+/).pop()
  await expect(t.locator('thead')).toContainText('Sharjah'); const all = await total(); await shot(page, 'dc-10-by-branch'); await fits(page)
  await page.getByTestId('cc-view-department').click(); await expect(t.locator('thead')).toContainText('Warehouse'); await expect(t.locator('thead')).toContainText('No department'); await expect(t.locator('thead')).not.toContainText('Sharjah'); expect(await total()).toBe(all); await shot(page, 'dc-11-by-department')
  await page.getByTestId('cc-view-centre').click(); await expect(t.locator('thead')).toContainText('Head Office'); expect(await total()).toBe(all)
  await phone(page); await page.getByTestId('cc-view-department').click(); await fits(page); await shot(page, 'dc-12-phone-by-department')
})
test('The Owner: a project bills and its profit has its own column', async ({ page }) => {
  await signIn(page, 'layla')
  const d = (n: number) => new Date(Date.parse(T) + n * 86400000).toISOString().slice(0, 10)
  const pr = await post(page, '/projects', { name: 'Marina tower', customerId: 'c2', branchId: 'BR-DXB', start: d(-5), end: d(30), billing: 'fixed', contractValue: 8000 })
  await signIn(page, 'arjun'); await post(page, `/projects/${pr.id}/bill`, { percent: 50 })
  await signIn(page, 'layla'); await go(page, 'finance/cost-centres'); await page.getByTestId('cc-view-project').click()
  await expect(page.getByTestId('cc-table').locator('thead')).toContainText('Marina tower'); await expect(page.getByTestId('cc-best')).toContainText('Marina tower'); await shot(page, 'dc-13-by-project')
  await go(page, 'finance/cost-centre-master'); await expect(page.getByTestId('lm-cost_centre')).toContainText('Department'); await expect(page.getByTestId('lm-cost_centre')).toContainText('Marina tower'); await expect(page.getByTestId('lm-cost_centre').getByRole('button', { name: 'Delete' })).toHaveCount(1) // Head Office only: the others go with their department or project
  await shot(page, 'dc-14-cost-centres'); await fits(page)
  await phone(page); await fits(page); await shot(page, 'dc-15-phone-cost-centres')
})
test('Finance: a prepaid cost has its branch and, if wanted, a cost centre; a budget for a department', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'finance/amortization'); await page.getByTestId('amz-new').click()
  await page.getByTestId('amz-name').fill('Forklift lease'); await page.getByTestId('amz-amount').fill('1200'); await page.getByTestId('amz-branch').selectOption('BR-SHJ'); await page.getByTestId('amz-cc').selectOption('WAREHOUSE')
  const cc = await page.getByTestId('amz-cc').locator('option').allInnerTexts(); expect(cc.some(x => /^(Dubai|Sharjah|Abu Dhabi)$/.test(x))).toBe(false)
  await shot(page, 'dc-16-prepaid'); await fits(page); await page.getByTestId('amz-save').click()
  await expect(page.locator('tr', { hasText: 'Forklift lease' })).toContainText('Sharjah'); await expect(page.locator('tr', { hasText: 'Forklift lease' })).toContainText('Warehouse')
  await go(page, 'finance/budgets'); await page.getByTestId('bud-cc-WAREHOUSE').click(); await expect(page.getByTestId('bud-project')).toBeVisible(); await shot(page, 'dc-17-budgets'); await fits(page)
  await phone(page); await fits(page); await shot(page, 'dc-18-phone-budgets')
})
test('In Arabic', async ({ page }) => {
  await signIn(page, 'mariam', 'ar'); await go(page, 'hr/departments'); await expect(page.getByTestId('dept-new')).toContainText('قسم جديد'); await shot(page, 'dc-19-arabic-departments'); await fits(page)
  await signIn(page, 'arjun', 'ar'); await go(page, 'finance/cost-centres'); await page.getByTestId('cc-view-department').click(); await expect(page.getByTestId('cc-table')).toContainText('بدون قسم'); await shot(page, 'dc-20-arabic-report'); await fits(page)
})
