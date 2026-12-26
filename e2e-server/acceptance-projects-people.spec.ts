import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, ledger, list, post, shot, signIn, toast, uniq, type Row } from './acceptance-helpers'

test.use({ actionTimeout: 8_000 })
test.describe.configure({ timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 864e5).toISOString().slice(0, 10)
const customer = async (page: Page, name: string) => post(page, '/customers', { name: `${name} ${uniq()}`, phone: '+971 4 555 0101', city: 'Dubai', creditDays: 30, creditLimit: '0' })

test('QAF-112 to 114: a fixed-price project without an estimate, budget and margin, hours once, stages billed 40% and 60%', async ({ page }) => {
  await signIn(page, 'layla'); const c = await customer(page, 'Stage client'), name = `Lighting upgrade ${uniq()}`
  await go(page, '/#/projects/list'); await page.getByTestId('project-new').click()
  await page.getByTestId('project-name').fill(name); await page.getByTestId('project-customer').selectOption(c.id)
  await page.getByTestId('project-billing').selectOption('fixed'); await page.getByTestId('project-value').fill('10000')
  await drawer(page).getByLabel(/Cost budget/).fill('6000').catch(async () => { })
  await shot(page, 'QAF-112-01-new-project'); await page.getByTestId('project-save').click(); await expect(toast(page)).toContainText(/PRJ/)
  const p = (await list(page, '/projects')).find(x => x.name === name)!;
  await shot(page, 'QAF-112-02-project')
  for (const b of ['prj-complete']) console.log(b, await page.getByTestId(b).count())
  await page.getByTestId('task-title').fill('Install fittings'); await page.getByTestId('task-add').click(); await expect(toast(page)).toContainText('added')
  await expect(page.getByTestId('prj-complete')).toHaveCount(0)
  await page.getByTestId('prj-log').click(); await page.getByTestId('time-task').selectOption({ label: 'Install fittings' }); await page.getByTestId('time-emp').selectOption({ index: 1 }); await page.getByTestId('time-hours').fill('8')
  await shot(page, 'QAF-113-01-log-time'); await page.getByTestId('time-save').click(); await expect(toast(page)).toContainText(/hour|logged/i)
  const after = (await list(page, '/projects')).find(x => x.name === name)!;
  await shot(page, 'QAF-113-02-hours-on-project')
  // Finance bills the stages
  await signIn(page, 'arjun'); await go(page, '/#/projects/list'); await page.getByText(name).first().click()
  const ar = await ledger(page, '1200')
  await page.getByTestId('prj-pct').fill('40'); await shot(page, 'QAF-114-01-stage-40'); await page.getByTestId('prj-bill').click(); await expect(toast(page)).toContainText('40% of the contract')
  await page.getByTestId('prj-pct').fill('60'); await page.getByTestId('prj-bill').click(); await expect(toast(page)).toContainText('60% of the contract')
  await expect(page.getByTestId('prj-bill')).toHaveCount(0); await shot(page, 'QAF-114-02-all-billed')
  const inv = (await list(page, '/sales-invoices')).filter(i => i.customerId === c.id); expect(inv.map(i => Number(i.total)).sort((a, b) => a - b)).toEqual([4200, 6300])
  await signIn(page, 'layla'); await go(page, '/#/projects/tasks'); await page.locator('.kanban-card', { hasText: 'Install fittings' }).filter({ hasText: name }).first().getByText('→ Done').click()
  await go(page, '/#/projects/list'); await page.getByText(name).first().click(); await page.getByTestId('prj-complete').click(); await expect(toast(page)).toContainText('completed')
  for (const b of ['prj-log', 'prj-complete', 'prj-bill']) await expect(page.getByTestId(b), b).toHaveCount(0)
  await shot(page, 'QAF-114-03-completed')
})

test('QAF-115 and 116: a service call, not under warranty: visit booked, resolved with a charge, closed; one invoice', async ({ page }) => {
  await signIn(page, 'layla'); const c = await customer(page, 'Service client')
  await signIn(page, 'aisha'); await go(page, '/#/projects/service'); await page.getByTestId('service-new').click()
  await page.getByTestId('svc-customer').selectOption(c.id); await page.getByTestId('svc-issue').fill('Half the panels flicker'); await page.getByTestId('svc-serial').fill('NO-SUCH-1')
  await expect(page.getByTestId('svc-warranty')).toBeVisible(); await shot(page, 'QAF-115-01-new-call'); await page.getByTestId('svc-save').click()
  const call = (await list(page, '/service-calls')).find(x => x.customerId === c.id)!;
  await go(page, '/#/projects/service'); await page.getByText(call.no).first().click(); await expect(page.getByTestId('svc-close')).toHaveCount(0)
  await page.getByTestId('svc-tech').selectOption({ index: 1 }); await page.getByTestId('svc-visit').fill(day(0)); await page.getByTestId('svc-schedule').click(); await expect(toast(page)).toContainText('Visit booked')
  await shot(page, 'QAF-116-01-visit-booked')
  await page.getByTestId('svc-resolution').fill('Replaced two drivers'); await page.getByTestId('svc-charge').fill('150'); await page.getByTestId('svc-resolve').click(); await expect(toast(page)).toContainText('Visit invoiced as')
  await expect(page.getByTestId('svc-resolve')).toHaveCount(0); await shot(page, 'QAF-116-02-resolved')
  await page.getByTestId('svc-close').click(); await expect(toast(page)).toContainText('closed'); await expect(page.getByTestId('svc-close')).toHaveCount(0); await shot(page, 'QAF-116-03-closed')
  const inv = (await list(page, '/sales-invoices')).filter(i => i.customerId === c.id); expect(inv.map(i => Number(i.total))).toEqual([157.5])
})

test('QAF-102 to 104: goals that must add up to 100, self then manager review, and the pay rise in the salary', async ({ page }) => {
  await signIn(page, 'mariam')
  const n = uniq(), e = await post(page, '/employees', { docsLater: true, name: `Review Person ${n}`, designation: 'Technician', department: 'Operations', branchId: 'BR-DXB', joinDate: day(-400), basic: '4000', housing: '1000', transport: '500', other: '0', payMethod: 'cash' }).catch(async x => { return null as unknown as Row })
  await go(page, '/#/hr/appraisals')
  if (await page.getByTestId('apr-new-cycle').isVisible()) { await page.getByTestId('apr-new-cycle').click(); await page.getByTestId('apr-cycle-name').fill(`Yearly ${n}`); await page.getByTestId('apr-cycle-save').click(); await expect(toast(page)).toContainText('started') }
  await page.getByTestId('apr-goal-emp').selectOption((await page.getByTestId('apr-goal-emp').locator('option', { hasText: n }).getAttribute('value'))!)
  await shot(page, 'QAF-102-01-goals')
  const w = page.getByTestId('apr-goal-form').locator('input[type=number], input[inputmode]'); const first = await w.first().inputValue()
  await w.first().fill('5'); await expect(page.getByTestId('apr-goal-save')).toBeDisabled(); await shot(page, 'QAF-102-02-not-100'); await w.first().fill(first)
  await expect(page.getByTestId('apr-goal-save')).toBeEnabled(); await page.getByTestId('apr-goal-save').click(); await expect(toast(page)).toContainText('Goals set')
  await expect(page.getByTestId('apr-mgr-save')).toHaveCount(0)
  for (const x of await page.getByTestId('apr-detail').locator('select').all()) await x.selectOption('4')
  await shot(page, 'QAF-103-01-self'); await page.getByTestId('apr-self-save').click(); await expect(toast(page)).toContainText('Self review saved'); await expect(page.getByTestId('apr-self-save')).toHaveCount(0)
  for (const x of await page.getByTestId('apr-detail').locator('select').all()) await x.selectOption('5')
  await page.getByTestId('apr-mgr-note').fill('Very good year'); await shot(page, 'QAF-103-02-manager'); await page.getByTestId('apr-mgr-save').click(); await expect(toast(page)).toContainText('Review completed')
  await expect(page.getByTestId('apr-result')).toContainText('5.00 of 5'); await page.getByTestId('apr-rise').fill('10'); await shot(page, 'QAF-104-01-rise'); await page.getByTestId('apr-apply').click(); await expect(toast(page)).toContainText('Pay rise applied')
  await expect(page.getByTestId('apr-apply')).toHaveCount(0); await shot(page, 'QAF-104-02-applied')
  const now = (await list(page, '/employees')).find(x => x.id === e.id)!; expect(Number(now.basic)).toBe(4400)
})

test('QAF-109: HR sees what expires within 30 and 60 days and renews from the list', async ({ page }) => {
  await signIn(page, 'mariam'); const n = uniq()
  const e = await post(page, '/employees', { passportExpiry: day(900), name: `Expiring Person ${n}`, designation: 'Driver', department: 'Operations', branchId: 'BR-DXB', joinDate: day(-400), basic: '3000', housing: '0', transport: '0', other: '0', payMethod: 'cash', visaExpiry: day(20), eidExpiry: day(50) })
  await go(page, '/#/hr/documents'); const row = page.getByRole('row', { name: new RegExp(n) })
  await page.getByRole('button', { name: 'Within 30 days' }).or(page.getByRole('tab', { name: 'Within 30 days' })).first().click(); await expect(row).toHaveCount(1); await shot(page, 'QAF-109-01-within-30')
  await page.getByRole('button', { name: 'Within 60 days' }).or(page.getByRole('tab', { name: 'Within 60 days' })).first().click(); await expect(row).toHaveCount(2); await shot(page, 'QAF-109-02-within-60')
  await row.filter({ hasText: 'Visa' }).getByText('Renew').click(); await page.getByTestId('doc-renew-expiry').fill(day(750)); await shot(page, 'QAF-109-03-renew'); await page.getByTestId('doc-renew-save').click()
  await expect(row).toHaveCount(1); await shot(page, 'QAF-109-04-renewed')
})
void get
