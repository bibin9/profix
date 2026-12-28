import { test, expect, type Page } from '@playwright/test'

/* Sales Commission Management (28 Dec), on the screens and by the role that does each step: a policy set up without a developer,
   tested, activated, targets, processing, approval, payment, dashboards and reports; what each role sees; the same on a phone. */
const PW = 'Profix-e2e-2026', FIRST = 'Lantern over the creek 71', OWN = 'Quiet harbour morning 58', NEW = ['nadia', 'omar', 'sam'], SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let shots = 0
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${String(++shots).padStart(2, '0')}-${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(NEW.includes(who) ? OWN : PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, screen: string) => { await page.goto(`/#/sales/commission-${screen}`); await expect(page.getByTestId({ dashboard: 'cd-page', policies: 'cp-page', targets: 'ct-page', processing: 'cx-page', approvals: 'cv-page', settlements: 'cl-page', reports: 'cr-page' }[screen]!)).toBeVisible() }
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), M0 = `${today.slice(0, 7)}-01`
/** Nothing on the page is wider than the screen. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
const ids: Row = {}
test.describe.configure({ mode: 'serial' })

test('the data: a second finance user, a salesman in Abu Dhabi, sales in two branches, part and full payments', async ({ page }) => {
  await signIn(page, 'layla')
  await get(page, '/process/setup')
  for (const [email, name, roleId, branches] of [['nadia', 'Nadia Aziz', 'finance', 'all'], ['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sam', 'Sam Haddad', 'sales', 'all']] as const) ids[email] = (await post(page, '/users', { email: `${email}@marwacoast.example`, name, roleId, branches, password: FIRST })).id
  ids.aisha = ((await get(page, '/users')) as unknown as Row[]).find(u => u.email === 'aisha@marwacoast.example')!.id
  await post(page, '/items', { sku: 'SRV-C', name: 'Site installation', uom: 'PCS', kind: 'service', salePrice: '100' })
  ids.customer = (await post(page, '/customers', { name: 'Harbour Fit Out LLC', city: 'Dubai', creditDays: 180 })).id
  ids.second = (await post(page, '/customers', { name: 'Corniche Interiors LLC', city: 'Abu Dhabi', creditDays: 180 })).id
  for (const u of NEW) { await page.context().clearCookies(); await post(page, '/auth/login', { email: `${u}@marwacoast.example`, password: FIRST }); await post(page, '/auth/change-password', { current: FIRST, next: OWN }) }
  await signIn(page, 'layla')
  const sell = (salesmanId: string, customerId: string, wh: string, lines: object[]) => post(page, '/sales-invoices', { salesmanId, customerId, date: M0, wh, deliver: true, lines })
  const pay = (inv: Row, customerId: string, amount: string) => post(page, '/customer-receipts', { customerId, date: today, bankAccount: '1110', amount, allocations: [{ invoiceId: inv.id, amount }] })
  const a = ids.inv1 = await sell(ids.aisha, ids.customer, 'WH-DXB-MAIN', [{ sku: 'SRV-C', qty: 1, unitPrice: '60000' }]); await pay(a, ids.customer, '63000.00')
  const b = ids.inv2 = await sell(ids.aisha, ids.second, 'WH-DXB-MAIN', [{ sku: 'SRV-C', qty: 1, unitPrice: '20000' }, { sku: 'LED-12', qty: 5, unitPrice: '100' }]); await pay(b, ids.second, '10762.50')
  ids.inv3 = await sell(ids.sam, ids.second, 'WH-DXB-MAIN', [{ sku: 'SRV-C', qty: 2, unitPrice: '15000' }]); await pay(ids.inv3, ids.second, '31500.00')
})

test('Finance sets up a slab policy from a template, sees what is wrong with it, tests it and activates it', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'policies'); await shot(page, 'policies-empty')
  await page.getByTestId('cp-new').click(); await expect(page.getByTestId('cp-templates')).toBeVisible(); await shot(page, 'policy-templates')
  await page.getByTestId('cp-t-slab').click(); await expect(page.getByTestId('cp-form')).toBeVisible()
  await expect(page.getByTestId('cp-save')).toBeDisabled()
  await page.getByTestId('cp-name').fill('Monthly sales slabs')
  await page.getByTestId('cp-from').fill(M0)
  for (const [i, r] of ['1', '2', '3', '4'].entries()) await page.getByTestId(`cp-m0-rate-${i}`).fill(r)
  await page.getByTestId('cp-m0-from-1').fill('40000'); await expect(page.getByTestId('cp-m0-slab-problems')).toContainText('overlap'); await expect(page.getByTestId('cp-save')).toBeDisabled(); await shot(page, 'policy-slab-overlap')
  await page.getByTestId('cp-m0-from-1').fill('55000'); await expect(page.getByTestId('cp-m0-slab-problems')).toContainText('Nothing covers')
  await page.getByTestId('cp-m0-from-1').fill('50000'); await expect(page.getByTestId('cp-m0-slab-problems')).toHaveCount(0)
  await page.getByTestId('cp-release').selectOption('partial')
  await expect(page.getByTestId('cp-salesmen-all')).toHaveText('All salesmen'); await shot(page, 'policy-form')
  await page.getByTestId('cp-test').click(); await page.getByTestId('cs-run').click(); await expect(page.getByTestId('cs-result')).toContainText('Aisha')
  // Aisha: 80,500 → 50,000 at 1% and 30,500 at 2% = 1,110; Sam: 30,000 at 1% = 300
  await expect(page.getByTestId('cs-result')).toContainText('1,410.00'); await shot(page, 'simulator-past-sales')
  await page.getByTestId('cs-sample').click(); await page.getByTestId('cs-sales-0').fill('150000'); await page.getByTestId('cs-paid-0').fill('50'); await page.getByTestId('cs-run').click()
  await expect(page.getByTestId('cs-result')).toContainText('3,000.00'); await expect(page.getByTestId('cs-result')).toContainText('1,500.00'); await shot(page, 'simulator-sample')
  await page.getByTestId('cs-pop').getByRole('button', { name: 'Close' }).last().click()
  expect((await get(page, '/commission-processing')).rows).toHaveLength(0)
  await page.getByTestId('cp-save').click(); await toast(page, 'saved as a draft')
  await expect(page.getByTestId('cp-view')).toContainText('Draft'); await expect(page.getByTestId('cp-deactivate')).toHaveCount(0); await shot(page, 'policy-draft')
  await page.getByTestId('cp-activate').click(); await page.getByTestId('cp-activate-ok').click(); await toast(page, 'is active')
  await expect(page.getByTestId('cp-activate')).toHaveCount(0); await expect(page.getByTestId('cp-delete')).toHaveCount(0); await expect(page.getByTestId('cp-deactivate')).toBeVisible()
})

test('processing: preview, save, the breakdown of a sale, an adjustment with a reason, a shared sale', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'processing')
  await page.getByTestId('cx-calc').click(); await expect(page.getByTestId('cc-preview')).toContainText('Aisha'); await shot(page, 'processing-preview')
  await page.getByTestId('cc-ok').click(); await expect(page.getByTestId('cc-pop')).toHaveCount(0)
  await expect(page.getByTestId('cx-total')).toContainText('1,410'); await shot(page, 'processing')
  await page.getByTestId('cx-table').getByText(ids.inv2.docNo).first().click(); await expect(page.getByTestId('cm-earning')).toContainText('Part released'); await expect(page.getByTestId('cm-lines')).toContainText('LED-12'); await shot(page, 'commission-breakdown')
  await page.getByTestId('cx-share').click(); await expect(page.getByTestId('csh-pct-0')).toHaveValue('100'); await page.getByTestId('csh-pct-0').fill('60'); await page.getByTestId('csh-add').click(); await page.getByTestId('csh-user-1').selectOption(ids.sam)
  await expect(page.getByTestId('csh-save')).toBeDisabled(); await page.getByTestId('csh-reason').fill('Sold together'); await shot(page, 'share-a-sale'); await page.getByTestId('csh-save').click(); await toast(page, 'Shares saved')
  await page.getByTestId('cx-adjust').click(); await page.getByTestId('ca-user').selectOption(ids.sam); await page.getByTestId('ca-amount').fill('75'); await expect(page.getByTestId('ca-save')).toBeDisabled()
  await page.getByTestId('ca-reason').fill('Helped on the Harbour site'); await shot(page, 'adjustment'); await page.getByTestId('ca-save').click(); await toast(page, 'Adjustment saved')
  await expect(page.getByTestId('cx-table')).toContainText('Adjustment')
  const rows = (await get(page, '/commission-processing')).rows as Row[]
  expect(rows.filter(r => r.docNo === ids.inv2.docNo).map(r => r.salesman).sort()).toEqual(['Aisha Rahman', 'Sam Haddad'].sort().map(x => expect.stringContaining(x.split(' ')[0]!)))
})

test('approval: sheets are drafts, Finance submits, another approves; nobody approves what they submitted', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'processing')
  await page.getByTestId('cx-sheets').click(); await shot(page, 'prepare-sheets'); await page.getByTestId('cg-ok').click(); await toast(page, 'Saved as draft')
  await expect(page.getByTestId('cv-page')).toBeVisible(); await expect(page.getByTestId('cv-table')).toContainText('Draft'); await shot(page, 'approvals-drafts')
  await page.getByTestId('cv-table').getByText('Aisha').first().click(); await expect(page.getByTestId('cv-approve')).toHaveCount(0); await page.getByTestId('cv-submit').click(); await toast(page, 'submitted')
  await expect(page.getByTestId('cv-submit')).toHaveCount(0); await expect(page.getByTestId('cv-approve')).toHaveCount(0); await shot(page, 'sheet-submitted')
  await page.getByTestId('cv-pop').getByRole('button', { name: 'Close' }).last().click()
  await page.getByTestId('cv-table').getByText('Sam Haddad').first().click(); await page.getByTestId('cv-submit').click(); await toast(page, 'submitted')
  await signIn(page, 'nadia'); await page.goto('/#/reports/approvals'); await expect(page.getByTestId('pa-table')).toContainText('Commission approval sheet'); await shot(page, 'my-tasks')
  await page.locator('[data-testid^="pa-review-"]').first().click(); await expect(page.getByTestId('pa-review-lines')).toBeVisible(); await shot(page, 'my-tasks-review'); await page.getByTestId('pa-review-approve').click(); await toast(page, 'approved')
  await go(page, 'approvals'); await expect(page.getByTestId('cv-table')).toContainText('Submitted')
  await page.locator('[data-testid="cv-table"] tbody input[type=checkbox]').first().check(); await shot(page, 'bulk-approve'); await page.getByTestId('cv-many-approve').click(); await page.getByTestId('cv-many-ok').click(); await toast(page, '1 of 1 done')
  await page.getByTestId('cv-tab-approved').click(); await expect(page.getByTestId('cv-table')).toContainText('Sam Haddad'); await shot(page, 'approvals-approved')
})

test('payment: one by payment voucher from the bank, one by payroll; each once', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'settlements'); await expect(page.getByTestId('cl-owed')).toContainText('Aisha'); await shot(page, 'settlements-owed')
  await page.getByTestId('cl-new').click(); await page.getByTestId('cl-method').selectOption('payment'); await expect(page.getByTestId('cl-save')).toBeDisabled()
  await page.getByTestId('cl-bank').selectOption('1110'); await page.getByTestId('cl-ref').fill('TT 4471'); await page.getByTestId(`cl-${ids.aisha}`).uncheck(); await shot(page, 'settlement-form'); await page.getByTestId('cl-save').click()
  await expect(page.getByTestId('cl-pop')).toContainText('Draft'); await page.getByTestId('cl-submit').click(); await toast(page, 'paid'); await expect(page.getByTestId('cl-submit')).toHaveCount(0); await expect(page.getByTestId('cl-pop')).toContainText('Journal'); await shot(page, 'settlement-paid')
  await page.getByTestId('cl-pop').getByRole('button', { name: 'Close' }).last().click(); await expect(page.getByTestId('cl-owed')).not.toContainText('Sam Haddad')
})

test('a change of an active policy needs a reason and makes a version; approved commission stays', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'policies'); const before = (await get(page, '/commission-processing')).rows.map((r: Row) => [r.id, r.approved])
  await page.getByTestId('cp-table').getByText('Monthly sales slabs').click(); await page.getByTestId('cp-edit').click(); await page.getByTestId('cp-m0-rate-0').fill('5'); await expect(page.getByTestId('cp-save')).toBeDisabled()
  await page.getByTestId('cp-reason').fill('New rates agreed'); await shot(page, 'policy-change'); await page.getByTestId('cp-save').click(); await toast(page, 'version 2'); await expect(page.getByTestId('cp-versions')).toContainText('New rates agreed'); await shot(page, 'policy-versions')
  expect((await get(page, '/commission-processing')).rows.map((r: Row) => [r.id, r.approved])).toEqual(before)
  await page.getByTestId('cp-duplicate').click(); await expect(page.getByTestId('cp-name')).toHaveValue('Copy of Monthly sales slabs')
})

test('every method shows only its own fields; "+ New" opens over the policy and keeps what was typed', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'policies')
  for (const m of ['sales', 'profit', 'collection', 'target', 'achievement', 'fixed', 'product', 'mixed']) { await page.getByTestId('cp-new').click(); await page.getByTestId(`cp-t-${m}`).click(); await page.getByTestId('cp-how').scrollIntoViewIfNeeded(); await shot(page, `method-${m}`); if (m !== 'mixed') await page.getByTestId('cp-form').getByRole('button', { name: 'Cancel' }).last().click() }
  await page.getByTestId('cp-name').fill('Kept while adding')
  await page.getByTestId('cp-teams-add').selectOption('__new__'); await page.getByTestId('team-name').fill('Projects team'); await page.getByTestId('team-manager').selectOption(ids.aisha); await page.getByTestId('team-save').click(); await expect(page.getByTestId('cp-teams')).toContainText('Projects team')
  await page.getByTestId('cp-groups-add').selectOption('__new__'); await shot(page, 'new-customer-group-popup')
  await page.keyboard.press('Escape'); await expect(page.getByTestId('cp-name')).toHaveValue('Kept while adding'); await shot(page, 'policy-scope')
})

test('targets, dashboards and every report', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'targets'); await page.getByTestId('ct-table').getByText('Sam Haddad').click()
  await page.getByTestId('ct-same').fill('40000'); await page.getByTestId('ct-fill').click(); await shot(page, 'targets-year'); await page.getByTestId('ct-save').click(); await toast(page, 'saved'); await shot(page, 'targets')
  await signIn(page, 'arjun'); await go(page, 'dashboard'); await expect(page.getByTestId('cd-table')).toContainText('Sam Haddad'); await shot(page, 'dashboard-management'); await page.getByTestId('cd-who').selectOption(ids.sam); await expect(page.getByTestId('cd-target')).toContainText('%'); await shot(page, 'dashboard-one-salesman')
  await go(page, 'reports')
  for (const r of ['salesman', 'paid', 'target', 'profit', 'customer', 'product', 'waiting', 'corrections', 'statement', 'detail']) { await page.getByTestId('cr-report').selectOption(r); await expect(page.getByTestId(`cr-${r}`).locator('tbody tr').first()).toBeVisible(); await shot(page, `report-${r}`) }
  await page.getByTestId('cr-report').selectOption('salesman'); await page.getByTestId('cr-salesman').getByText('Aisha').first().waitFor({ state: 'attached' }); await page.locator('[data-testid="cr-salesman"] tbody tr').first().click(); await expect(page.getByTestId('cr-drill')).toBeVisible(); await shot(page, 'report-drill-down')
  await page.getByTestId('cr-drill').getByRole('button', { name: 'Close' }).last().click()
  await page.getByTestId('cr-export').click(); const file = page.waitForEvent('download'); await page.getByTestId('cr-export-excel').click(); expect((await file).suggestedFilename()).toMatch(/\.xlsx$/)
})

test('roles: a salesman sees only their own, a branch manager their branch, the warehouse nothing', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'dashboard'); await expect(page.getByText('My Commission')).toBeVisible(); await expect(page.getByTestId('cd-who')).toHaveCount(0); await shot(page, 'dashboard-salesman')
  await go(page, 'processing'); await expect(page.getByTestId('cx-calc')).toHaveCount(0); await expect(page.getByTestId('cx-adjust')).toHaveCount(0); await expect(page.getByTestId('cx-table')).not.toContainText('Sam Haddad'); await shot(page, 'salesman-processing')
  await go(page, 'policies'); await expect(page.getByTestId('cp-new')).toHaveCount(0); await expect(page.getByTestId('cp-settings')).toHaveCount(0); await shot(page, 'salesman-policies')
  await go(page, 'settlements'); await expect(page.getByTestId('cl-new')).toHaveCount(0); await go(page, 'reports'); await expect(page.getByTestId('cr-page')).not.toContainText('Sam Haddad')
  await signIn(page, 'omar'); await go(page, 'dashboard'); await shot(page, 'dashboard-branch-manager'); await go(page, 'approvals'); await expect(page.getByTestId('cv-many-approve')).toHaveCount(0)
  await signIn(page, 'yousuf'); await page.goto('/#/sales/commission-policies'); await page.waitForTimeout(800); await expect(page.getByTestId('cp-new')).toHaveCount(0); await shot(page, 'warehouse-no-access'); expect((await get(page, '/commission-policies')).rows).toEqual([]); expect((await get(page, '/commission-reports')).rows).toEqual([])
})

test('on a phone: every screen fits, and a policy can be read and a sheet opened', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'arjun')
  for (const s of ['dashboard', 'policies', 'targets', 'processing', 'approvals', 'settlements', 'reports']) { await go(page, s); await page.waitForTimeout(500); await fits(page); await shot(page, `phone-${s}`) }
  await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-slab').click(); await shot(page, 'phone-policy-form'); await page.getByTestId('cp-how').scrollIntoViewIfNeeded(); await shot(page, 'phone-policy-slabs'); await page.getByTestId('cp-form').getByRole('button', { name: 'Cancel' }).last().click()
  await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-product').click(); await page.getByTestId('cp-m0-rates').scrollIntoViewIfNeeded(); await shot(page, 'phone-policy-products')
})

test('every list on the policy: search finds text in the middle, "+ New" opens over the policy, saves and is chosen', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-sales').click(); await page.getByTestId('cp-name').fill('Gap audit')
  const kept = async (box: string, text: string) => { await expect(page.getByTestId(box)).toContainText(text); await expect(page.getByTestId('cp-name')).toHaveValue('Gap audit') }
  const pop = page.locator('.drawer').last()
  const leave = async () => { await page.getByRole('button', { name: 'Close', exact: true }).last().click(); const ask = page.getByRole('button', { name: 'Discard', exact: true }); if (await ask.count()) await ask.click(); await expect(page.locator('.drawer')).toHaveCount(0) }
  await page.getByTestId('cp-customers-add').click(); await page.getByTestId('select-search-input').fill('interi'); await expect(page.getByTestId('select-search').getByRole('option', { name: /Corniche Interiors/ })).toBeVisible(); await shot(page, 'gap-search-middle'); await page.getByTestId('select-search').getByRole('option', { name: /Corniche Interiors/ }).click(); await kept('cp-customers', 'Corniche Interiors')
  await page.getByTestId('cp-customers-add').selectOption('__new__'); await expect(pop.getByTestId('party-name')).toBeVisible(); await pop.getByTestId('party-name').fill('Gap Customer LLC'); await shot(page, 'gap-new-customer'); await leave()
  await page.getByTestId('cp-branches-add').selectOption('__new__'); await pop.getByTestId('br-name').fill('Ajman'); const code = pop.getByTestId('br-code'); if (await code.count() && !(await code.inputValue())) await code.fill('AJM'); await pop.getByTestId('br-city').fill('Ajman'); await shot(page, 'gap-new-branch'); await pop.getByTestId('br-save').click(); await kept('cp-branches', 'Ajman')
  await page.getByTestId('cp-salesmen-add').selectOption('__new__'); await shot(page, 'gap-new-salesman'); await expect(pop).toContainText(/New salesman/); await leave()
  await page.getByTestId('cp-items-add').selectOption('__new__'); await shot(page, 'gap-new-item'); await expect(pop).toContainText(/New item/); await leave()
  await page.getByTestId('cp-categories-add').selectOption('__new__'); await page.getByTestId('cp-categories-add-new-name').fill('Gap category'); await shot(page, 'gap-new-category'); await page.getByTestId('cp-categories-add-new-save').click(); await kept('cp-categories', 'Gap category')
  await page.getByTestId('cp-brands-add').selectOption('__new__'); await page.getByTestId('cp-brands-add-new-name').fill('Gap brand'); await shot(page, 'gap-new-brand'); await page.getByTestId('cp-brands-add-new-save').click(); await kept('cp-brands', 'Gap brand')
  await shot(page, 'gap-policy-kept'); await page.getByTestId('cp-form').getByRole('button', { name: 'Cancel' }).last().click()
  await page.getByTestId('cp-settings').click(); await shot(page, 'settings'); await page.getByTestId('cp-settings-pop').locator('select').first().selectOption('__new__'); await pop.getByTestId('acc-name').fill('Sales incentive'); await shot(page, 'gap-new-account'); await pop.getByTestId('acc-save').click(); await expect(page.getByTestId('cp-settings-pop').locator('select').first().locator('option:checked')).toContainText('Sales incentive'); await page.getByTestId('cp-settings-pop').getByRole('button', { name: 'Cancel' }).click()
  await go(page, 'settlements'); await page.getByTestId('cl-new').click(); await page.getByTestId('cl-method').selectOption('payment'); await page.getByTestId('cl-bank').selectOption('__new__'); await expect(pop.getByTestId('bank-name')).toBeVisible(); await shot(page, 'gap-new-bank')
})

test('paid with payroll: sent by Finance, on the payslip once, Paid when the payroll is approved', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'settlements'); await page.getByTestId('cl-new').click(); await page.getByTestId('cl-method').selectOption('payroll'); await expect(page.getByTestId('cl-bank')).toHaveCount(0); await shot(page, 'payroll-settlement-form'); await page.getByTestId('cl-save').click(); await page.getByTestId('cl-submit').click(); await toast(page, /payroll/i); await shot(page, 'payroll-settlement-sent')
  await expect(page.getByTestId('cl-submit')).toHaveCount(0); const s = (await get(page, '/commission-settlements')).rows.find((r: Row) => r.method === 'payroll')
  await signIn(page, 'mariam'); await page.goto('/#/hr/payroll'); await page.getByTestId('pr-new').click(); await toast(page, /prepared/); const run = (await get(page, '/payroll')).rows[0], line = (await get(page, `/payroll/${run.id}`)).lines.find((l: Row) => l.name.startsWith('Aisha')); expect(line.commission).toBe(s.total); await shot(page, 'payroll-with-commission')
  await signIn(page, 'arjun'); await page.goto('/#/hr/payroll'); await page.getByTestId('pr-list').getByText(run.docNo, { exact: true }).click(); await page.getByTestId('pr-approve').click(); await toast(page, 'approved')
  await go(page, 'settlements'); await expect(page.getByTestId('cl-table')).not.toContainText('In payroll'); await page.getByTestId('cl-table').getByText(s.docNo).click(); await expect(page.getByTestId('cl-pop')).toContainText('Paid'); await shot(page, 'payroll-settlement-paid')
})

test('goods come back after payment: the commission goes down by a correction, the paid sheet stays, and the reports print', async ({ page }) => {
  await signIn(page, 'layla'); ids.inv1 ??= (await get(page, '/commission-processing')).rows.map((r: Row) => ({ id: r.refId, docNo: r.docNo, customer: r.customer })).find((r: Row) => r.customer === 'Harbour Fit Out LLC')
  await post(page, `/sales-invoices/${ids.inv1.id}/credit-note`, { date: today, reason: 'Part of the work was cancelled', lines: [{ lineNo: 1, qty: 0.5 }] })
  await signIn(page, 'arjun'); await go(page, 'processing'); const sheets = (await get(page, '/commission-approvals')).rows
  await page.getByTestId('cx-calc').click(); await expect(page.getByTestId('cc-preview')).toBeVisible(); await shot(page, 'return-preview'); await page.getByTestId('cc-ok').click(); await expect(page.getByTestId('cc-pop')).toHaveCount(0)
  await page.getByTestId('cx-table').getByText(ids.inv1.docNo).first().click(); await expect(page.getByTestId('cm-earning')).toBeVisible(); await shot(page, 'return-breakdown'); await page.getByTestId('cm-earning').getByRole('button', { name: 'Close' }).last().click()
  expect((await get(page, '/commission-approvals')).rows).toEqual(sheets)
  // what was already paid is taken back on a new sheet, which is approved like any other
  await page.getByTestId('cx-sheets').click(); await page.getByTestId('cg-ok').click(); await toast(page, 'Saved as draft')
  const back = (await get(page, '/commission-approvals')).rows.find((r: Row) => r.status === 'Draft' && Number(r.total) < 0); expect(back).toBeTruthy()
  await page.getByTestId('cv-table').getByText(back.docNo).click(); await shot(page, 'return-sheet'); await page.getByTestId('cv-submit').click(); await toast(page, 'submitted')
  await signIn(page, 'nadia'); await go(page, 'approvals'); await page.getByTestId('cv-table').getByText(back.docNo).click(); await page.getByTestId('cv-approve').click(); await toast(page, 'approved')
  await go(page, 'processing'); await expect(page.getByTestId('cx-table')).toContainText('To recover'); await shot(page, 'return-to-recover')
  await go(page, 'reports'); await page.getByTestId('cr-report').selectOption('corrections'); await expect(page.getByTestId('cr-corrections')).toContainText(ids.inv1.docNo); await shot(page, 'return-corrections')
  await page.getByTestId('cr-report').selectOption('statement'); await expect(page.getByTestId('cr-statement').locator('tbody tr').first()).toBeVisible(); if (SHOTS) await page.pdf({ path: `${SHOTS}/statement.pdf`, format: 'A4', printBackground: true })
})

test('in Arabic, right to left, on a desktop and a phone', async ({ page }) => {
  await signIn(page, 'arjun'); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const s of ['dashboard', 'policies', 'targets', 'processing', 'approvals', 'settlements', 'reports']) { await go(page, s); await page.waitForTimeout(400); await fits(page); await shot(page, `ar-${s}`) }
  await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-slab').click(); await shot(page, 'ar-policy-form'); await page.getByTestId('cp-form').getByRole('button').last().click()
  await page.setViewportSize({ width: 390, height: 844 }); for (const s of ['dashboard', 'processing', 'reports']) { await go(page, s); await page.waitForTimeout(400); await fits(page); await shot(page, `ar-phone-${s}`) }
})
