import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { completeTax } from './party-helpers'

/* Workflow Studio, Phase 3 step 3: new and changed customers, suppliers and items under the approval rules, on the screens.
   Layla (Owner) adds the ready-made approvals; Aisha (Sales, Dubai and Abu Dhabi) and Yousuf (Warehouse, Sharjah) enter; Arjun (Finance)
   decides; Zayd (Sales, every branch), Omar (Branch Manager, Dubai) and Mariam (HR) see no button. All rules are taken off at the end. */
const PW = 'Profix-e2e-2026', NEW_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const MADE = ['omar', 'zkhan']
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: MADE.includes(who) ? NEW_PW : PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
/** Arabic chosen on the sign-in screen, as a person does: set behind an open session, the account's own saved language could win. */
const signInArabic = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }); await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(MADE.includes(who) ? NEW_PW : PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { for (let k = 0; k < 6 && await page.locator('.drawer').count(); k++) { await page.keyboard.press('Escape'); const d = page.getByRole('button', { name: /^Discard/ }); if (await d.count()) await d.first().click(); await page.waitForTimeout(150) } await page.goto(`/#/${hash}`); await page.reload() }
const toast = (page: Page) => page.locator('.toast').last()
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const inbox = async (page: Page, tab = 'mine') => { await go(page, 'reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId(`pa-tab-${tab}`).click() }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const popup = (page: Page) => page.locator('.drawer.drawer-quick').last()
const N = String(Date.now() % 100000), CUST = `Desert Rose Trading ${N}`, SUPP = `Gulf Steel Supply ${N}`, ITEM = `Steel shelf ${N}`, SKU = `SHELF-${N}`
let order = '', cust = '', supp = ''
const code = async (page: Page, what: 'customers' | 'suppliers', id: string) => (await api(page, 'get', `/${what}/${id}`)).code as string
const openOrder = async (page: Page, no: string) => { await go(page, 'sales/orders'); const at = page.getByTestId('branch-select'); await expect(page.getByTestId('user-menu')).toBeVisible(); if (await at.count()) await at.selectOption({ label: 'Dubai' }); await page.getByRole('row', { name: new RegExp(no) }).first().click() }
const edit = (page: Page) => page.locator('.drawer').last().getByRole('button', { name: /^(Edit|Edit details|Edit item)$/ }).first().click()
const openRecord = async (page: Page, list: string, name: string) => { await go(page, list); await page.locator('table').getByText(name, { exact: true }).first().click(); await expect(page.locator('.drawer').last()).toContainText(name) }
const quick = async (page: Page, name: string) => { const p = popup(page); await p.locator('.field', { hasText: 'Company name' }).locator('input').fill(name); await p.getByTestId('party-phone').fill('501234567'); await completeTax(p) }

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await api(page, 'get', '/process/setup')
  const users = await api(page, 'get', '/users') as unknown as Row[]
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['zkhan', 'Zayd Khan', 'sales', 'all']] as const) {
    if (users.some(x => String(x.email).startsWith(`${u}@`))) continue
    await api(page, 'post', '/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: 'Profix-start-2026' })
    await page.context().clearCookies(); const c = page.context().request
    expect((await c.post('/api/auth/login', { data: { email: `${u}@marwacoast.example`, password: 'Profix-start-2026' } })).ok()).toBe(true)
    expect((await c.post('/api/auth/change-password', { data: { current: 'Profix-start-2026', next: NEW_PW } })).ok()).toBe(true)
    await signIn(page, 'layla')
  }
  await page.close()
})
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  await api(page, 'put', '/process/templates/pt-masters/draft', { definition: {} }); await api(page, 'post', '/process/templates/pt-masters/publish', { note: 'standard again' })
  await page.close()
})

test('Owner: the ready-made approvals of customers, suppliers and items; nothing about a branch is offered', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-masters').click(); await shot(page, '01-three-kinds-of-record')
  const ready = async (kind: string, id: string) => { await page.getByTestId(`ps-open-${kind}`).click(); await page.getByTestId('ps-ready').click(); await none(page, 'ready-branch', 'ready-amount', 'ready-payroll'); if (id === 'newrecord') await shot(page, `02-ready-made-${kind}`); await page.getByTestId(`ready-${id}`).click(); await page.getByTestId('ready-w1').selectOption({ label: 'Arjun Menon' }).catch(async () => { await page.getByTestId('ready-w1').selectOption('r:finance') }); await page.getByTestId('ready-add').click(); await page.getByTestId('ps-panel-done').click() }
  await ready('customer', 'newrecord'); await ready('customer', 'limit'); await ready('supplier', 'bank'); await ready('item', 'newrecord'); await ready('item', 'price')
  await page.getByTestId('ps-open-customer').click(); await expect(page.locator('body')).not.toContainText('Only in branch'); await shot(page, '03-rules-of-customers'); await page.getByTestId('ps-panel-done').click()
  // the test panel answers for a change of the credit limit
  await page.getByTestId('ps-test').click(); await page.getByTestId('ps-t-what').selectOption('credit'); await page.getByTestId('ps-t-limit').fill('80000'); await page.getByTestId('ps-t-run').click()
  await expect(page.getByTestId('ps-t-gate-customer')).toContainText('Needs approval'); await shot(page, '04-test-panel'); await page.keyboard.press('Escape')
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Records'); await page.getByTestId('ps-publish-save').click()
  await expect.poll(async () => (await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === 'pt-masters').live.definition.approvals?.length ?? 0, { timeout: 15_000 }).toBe(5)
})

test('Sales: a new customer from the order, chosen at once; the draft says what it waits for and has no Submit', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'sales/orders'); await page.getByRole('button', { name: /New sales order/ }).first().click(); await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('so-customer').selectOption('__new__'); await quick(page, CUST); await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast(page)).toContainText('waits for'); await expect(page.locator('.drawer-quick')).toHaveCount(0); await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(CUST); await expect(page.getByTestId('so-wh')).toHaveValue('WH-DXB-MAIN'); await shot(page, '05-order-with-the-new-customer')
  cust = await page.getByTestId('so-customer').inputValue()
  const o = await api(page, 'post', '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '95' }] }); order = o.docNo
  await openOrder(page, order)
  await expect(page.getByTestId('proc-box')).toContainText('is not approved yet'); await none(page, 'so-submit', 'proc-submit', 'proc-approve'); await page.getByTestId('proc-box').scrollIntoViewIfNeeded(); await shot(page, '06-order-waits-for-its-customer')
  await openRecord(page, 'crm/customers', CUST); await expect(page.getByTestId('master-approval')).toHaveAttribute('data-status', 'pending'); await expect(page.getByTestId('ma-withdraw')).toBeVisible(); await none(page, 'ma-approve', 'ma-send', 'ma-drop'); await shot(page, '07-customer-its-maker')
  await go(page, 'crm/customers'); await expect(page.getByTestId('not-approved').first()).toBeVisible(); await shot(page, '08-customer-list-marked')
})

test('other roles: no button and nothing in My Tasks', async ({ page }) => {
  await signIn(page, 'aisha'); const no = await code(page, 'customers', cust)
  for (const who of ['zkhan', 'omar', 'yousuf', 'mariam']) { await signIn(page, who); await inbox(page); await none(page, `pa-row-${no}`); if (who === 'zkhan' || who === 'omar') { await openRecord(page, 'crm/customers', CUST); await expect(page.getByTestId('master-approval')).toBeVisible(); await none(page, 'ma-approve', 'ma-reject', 'ma-back', 'ma-withdraw'); if (who === 'zkhan') await shot(page, '09-another-salesperson') } }
})

test('Finance sends it back; Sales corrects and saves, which sends it again; approved: the order goes on', async ({ page }) => {
  await signIn(page, 'arjun'); const no = await code(page, 'customers', cust); await inbox(page); await none(page, `pa-approve-${no}`); await shot(page, '10-finance-my-tasks')
  await page.getByTestId(`pa-review-${no}`).click(); const v = page.getByTestId('pa-review'); await expect(v).toContainText(CUST); await expect(page.getByTestId('pa-review-next')).toContainText('once you approve'); await shot(page, '11-finance-review-new')
  await page.getByTestId('pa-review-back').click(); await page.getByTestId('pa-reason').fill('Set a credit limit'); await page.getByTestId('pa-reason-save').click(); await expect(toast(page)).toContainText('sent back')
  await signIn(page, 'aisha'); await inbox(page, 'returned'); await page.getByTestId(`pa-fix-${no}`).click(); await expect(page.getByTestId('master-approval')).toContainText('Set a credit limit'); await expect(page.getByTestId('ma-send')).toBeVisible(); await none(page, 'ma-withdraw', 'ma-approve'); await shot(page, '12-returned-to-sales')
  await edit(page); await page.getByTestId('party-credit-limit').fill('20000'); await page.getByTestId('party-save').click(); await expect(toast(page)).toContainText('waits for')
  await signIn(page, 'arjun'); await openRecord(page, 'crm/customers', CUST); await expect(page.getByTestId('ma-approve')).toBeVisible(); await shot(page, '13-finance-on-the-record'); await page.getByTestId('ma-approve').click(); await expect(toast(page)).toContainText('can now be used'); await none(page, 'master-approval', 'ma-approve')
  await signIn(page, 'aisha'); await openOrder(page, order); await none(page, 'proc-box'); await expect(page.getByTestId('so-submit')).toBeVisible(); await shot(page, '14-order-can-go-on'); await page.getByTestId('so-submit').click(); await none(page, 'so-submit')
})

test('a higher credit limit waits beside the record; rejected, corrected without typing it again, then approved', async ({ page }) => {
  await signIn(page, 'aisha'); await openRecord(page, 'crm/customers', CUST)
  await edit(page); await page.getByTestId('party-credit-limit').fill('90000'); await page.getByTestId('party-contact').fill('Huda Salem'); await page.getByTestId('party-save').click(); await expect(toast(page)).toContainText('The change waits for')
  expect(Number((await api(page, 'get', `/customers/${cust}`)).creditLimit)).toBe(20000)
  await openRecord(page, 'crm/customers', CUST); await expect(page.getByTestId('ma-lines')).toContainText('90,000'); await expect(page.getByTestId('ma-lines')).toContainText('20,000'); await shot(page, '15-change-waits-now-and-new')
  await edit(page); await expect(page.getByTestId('kept-waiting')).toBeVisible(); await shot(page, '16-form-says-it-waits')
  // a document is not held by a change that waits
  const q = await api(page, 'post', '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '95' }] }); expect(q.approval?.message ?? '').not.toContain('not approved yet')
  await signIn(page, 'arjun'); const no = await code(page, 'customers', cust); await inbox(page); await page.getByTestId(`pa-review-${no}`).click(); await expect(page.getByTestId('pa-review-next')).toContainText('Until you approve'); await shot(page, '17-finance-review-change')
  await page.getByTestId('pa-review').getByRole('button', { name: 'Reject' }).click(); await page.getByTestId('pa-reason').fill('Too high for a new customer'); await page.getByTestId('pa-reason-save').click(); await expect(toast(page)).toContainText('rejected')
  await signIn(page, 'aisha'); await openRecord(page, 'crm/customers', CUST); await expect(page.getByTestId('master-approval')).toContainText('Too high'); await expect(page.getByTestId('ma-drop')).toBeVisible(); await shot(page, '18-rejected-with-the-reason')
  await edit(page); await expect(page.getByTestId('kept-change')).toBeVisible(); await expect(page.getByTestId('party-credit-limit')).toHaveValue('90000'); await expect(page.getByTestId('party-contact')).toHaveValue('Huda Salem'); await shot(page, '19-what-was-typed-is-kept')
  await page.getByTestId('party-credit-limit').fill('60000'); await page.getByTestId('party-save').click(); await expect(toast(page)).toContainText('The change waits for')
  await signIn(page, 'arjun'); await openRecord(page, 'crm/customers', CUST); await page.getByTestId('ma-approve').click(); await expect(toast(page)).toContainText('is now in use'); await none(page, 'master-approval')
  const c = await api(page, 'get', `/customers/${cust}`); expect([Number(c.creditLimit), c.contact]).toEqual([60000, 'Huda Salem'])
})

test('a change that does not matter to a rule is saved at once', async ({ page }) => {
  await signIn(page, 'aisha'); await openRecord(page, 'crm/customers', CUST); await edit(page); await page.getByTestId('party-phone').fill('501234568'); await page.getByTestId('party-save').click(); await expect(toast(page)).toContainText('Saved'); await expect(toast(page)).not.toContainText('waits')
  await openRecord(page, 'crm/customers', CUST); await none(page, 'master-approval')
})

test('a supplier with bank details; a new item and a large price change, taken back and dropped', async ({ page }) => {
  await signIn(page, 'layla'); supp = (await api(page, 'post', '/suppliers', { name: SUPP, creditDays: 30, phone: '501112223', city: 'Dubai', country: 'AE', bankName: 'Emirates NBD', bankAccountNo: '1015000001' })).id

  await signIn(page, 'arjun'); const no = await code(page, 'suppliers', supp); await inbox(page); await page.getByTestId(`pa-review-${no}`).click(); await expect(page.getByTestId('pa-review')).toContainText('1015000001'); await shot(page, '20-supplier-bank-details'); await page.getByTestId('pa-review-approve').click(); await expect(toast(page)).toContainText('can now be used')
  await signIn(page, 'yousuf'); await api(page, 'post', '/items', { sku: SKU, name: ITEM, uom: 'PCS', stdCost: '60', salePrice: '100' }); await openRecord(page, 'inventory/items', ITEM); await expect(page.getByTestId('master-approval')).toHaveAttribute('data-status', 'pending'); await shot(page, '21-new-item-waits')
  await go(page, 'inventory/items'); await page.getByTestId('not-approved').first().scrollIntoViewIfNeeded().catch(() => {}); await signIn(page, 'arjun'); await inbox(page); await page.getByTestId(`pa-review-${SKU}`).click(); await page.getByTestId('pa-review-approve').click(); await expect(toast(page)).toContainText('can now be used')
  await signIn(page, 'yousuf'); await openRecord(page, 'inventory/items', ITEM); await edit(page); await page.locator('.field', { hasText: 'List price' }).locator('input').first().fill('150'); await page.locator('.drawer').last().getByRole('button', { name: /^Save( changes)?$/ }).first().click(); await expect(toast(page)).toContainText('The change waits for')
  await openRecord(page, 'inventory/items', ITEM); await expect(page.getByTestId('ma-lines')).toContainText('Selling price'); await shot(page, '22-price-change-waits'); await page.getByTestId('ma-withdraw').click(); await expect(page.getByTestId('master-approval')).toHaveAttribute('data-status', 'not_sent'); await none(page, 'ma-withdraw'); await shot(page, '23-taken-back')
  await page.getByTestId('ma-drop').click(); await page.getByTestId('ma-drop-yes').click(); await expect(toast(page)).toContainText('dropped'); await none(page, 'master-approval'); expect(Number((await api(page, 'get', `/items/${SKU}`)).salePrice)).toBe(100)
})

test('phone and Arabic', async ({ page }) => {
  await signIn(page, 'aisha'); const x = await api(page, 'get', `/customers/${cust}`); const r = await api(page, 'put', `/customers/${cust}`, { ...x, creditLimit: '75000' }); expect(r.waiting.action).toBe('change')
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'arjun'); await inbox(page); await page.getByTestId(`pa-review-${x.code}`).click(); await expect(page.getByTestId('pa-review-approve')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '24-phone-review')
  await go(page, 'crm/customers'); expect(await wide(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 900 }); await signInArabic(page, 'arjun')
  await openRecord(page, 'crm/customers', CUST); await expect(page.getByTestId('master-approval')).toContainText('بانتظار الموافقة'); await shot(page, '25-arabic'); await page.getByTestId('ma-approve').click(); await none(page, 'master-approval')
})
