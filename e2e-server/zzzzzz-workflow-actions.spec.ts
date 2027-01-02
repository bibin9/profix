import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, Phase 3 step 4: tasks, and next documents prepared as drafts, that PROfixs makes by itself, on the screens. Layla
   (Owner) sets them up; Yousuf (Warehouse, Sharjah) gets a delivery note draft and submits it; Arjun (Finance) gets the invoice draft;
   Aisha (Sales, Dubai and Abu Dhabi) and Mariam (HR) see none of it. The standard flow is put back at the end. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload() }
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const setup = async (page: Page, flow = 'sales') => { await go(page, 'settings/process'); await page.getByTestId(`ps-flow-${flow}`).click() }
const todo = async (page: Page) => { await go(page, 'reports/approvals'); await page.getByTestId('pa-tab-todo').click(); await expect(page.getByTestId('todo-list')).toBeVisible() }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const open = async (page: Page) => (await api(page, 'get', '/approvals/todo?box=open')).rows as Row[]
/** The timer of PROfixs makes the tasks within about 15 seconds. */
const waits = (page: Page, no: string, n = 1) => expect.poll(async () => (await open(page)).filter(t => t.docNo === no).length, { timeout: 40_000, intervals: [1000] }).toBe(n)
const order = async (page: Page, wh: string, qty: number, more: Row[] = []) => {
  const so = await api(page, 'post', '/sales-orders', { customerId: 'c1', wh, lines: [{ sku: 'MCB-32', qty, unitPrice: '60' }, ...more] })
  if (so.status === 'draft') await api(page, 'post', `/sales-orders/${so.id}/confirm`, {})
  return so
}
const SHIP = 'Pack and deliver the goods', BILL = 'Invoice what was delivered'
let so: Row = {}, small: Row = {}, svc: Row = {}, SERVICE = ''

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 100_000 })
test.beforeEach(() => forgetBranches())
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  const branch = (await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.flow === 'sales' && t.scopeKind === 'branch' && t.live)
  if (branch) await api(page, 'post', `/process/templates/${branch.id}/retire`, {})
  await api(page, 'put', '/process/templates/pt-sales/draft', { definition: {} }); await api(page, 'post', '/process/templates/pt-sales/publish', { note: 'standard again' })
  await page.close()
})

test('Owner: the first automatic task opens filled in, says itself in one sentence, and asks for what is missing', async ({ page }) => {
  await signIn(page, 'layla'); await setup(page)
  await expect(page.getByTestId('ps-auto-empty')).toBeVisible(); await page.getByTestId('ps-auto-new').scrollIntoViewIfNeeded(); await shot(page, '01-none-yet')
  await page.getByTestId('ps-auto-new').click(); await expect(page.getByTestId('ps-auto-pop')).toBeVisible()
  await expect(page.getByTestId('ps-auto-title')).toHaveValue('Follow up the quotation with the customer'); await expect(page.getByTestId('ps-auto-days')).toHaveValue('3')
  await page.getByTestId('ps-auto-on').selectOption('delivery_note'); await expect(page.getByTestId('ps-auto-title')).toHaveValue(SHIP); await expect(page.getByTestId('ps-auto-role-warehouse')).toBeChecked()
  await page.getByTestId('ps-auto-act-draft').check(); await page.getByTestId('ps-auto-due').fill('1')
  await expect(page.getByTestId('ps-auto-says')).toHaveText('Sales order confirmed, goods not delivered yet, at once · prepare the draft and ask Warehouse Supervisor · due in 1 day'); await shot(page, '02-new-task-form')
  // nobody chosen, or no words: it says so and cannot be saved
  await page.getByTestId('ps-auto-role-warehouse').uncheck(); await expect(page.getByTestId('ps-auto-says')).toHaveText('Choose who gets it.'); await expect(page.getByTestId('ps-auto-save')).toBeDisabled(); await shot(page, '03-nobody-chosen')
  await page.getByTestId('ps-auto-role-warehouse').check(); await page.getByTestId('ps-auto-title').fill(''); await expect(page.getByTestId('ps-auto-save')).toBeDisabled(); await page.getByTestId('ps-auto-title').fill(SHIP)
  await page.getByTestId('ps-auto-save').click(); await expect(page.getByTestId('ps-auto-list')).toContainText('prepare the draft and ask Warehouse')
})

test('Owner: a second one with a new group made in place, a total and a branch; nothing typed is lost', async ({ page }) => {
  await signIn(page, 'layla'); await setup(page)
  await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('delivery_note'); await page.getByTestId('ps-auto-act-draft').check(); await page.getByTestId('ps-auto-save').click()
  await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('invoice'); await page.getByTestId('ps-auto-act-draft').check(); await page.getByTestId('ps-auto-title').fill(BILL)
  await page.getByTestId('ps-auto-more').locator('summary').click(); await none(page, 'ps-auto-amount'); await page.getByTestId('ps-auto-branch-BR-SHJ').check()
  await page.getByTestId('ps-auto-group-new').click(); await shot(page, '04-new-group-in-place'); await page.keyboard.press('Escape')
  await expect(page.getByTestId('ps-auto-title')).toHaveValue(BILL); await expect(page.getByTestId('ps-auto-branch-BR-SHJ')).toBeChecked(); await expect(page.getByTestId('ps-auto-act-draft')).toBeChecked()
  await page.getByTestId('ps-auto-email').scrollIntoViewIfNeeded(); await shot(page, '05-more-choices'); await page.getByTestId('ps-auto-save').click()
  await expect(page.getByTestId('ps-auto-list')).toContainText('only in Sharjah')
  await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('payment'); await page.getByTestId('ps-auto-now').check(); await page.getByTestId('ps-auto-save').click()
  await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('invoice_first'); await page.getByTestId('ps-auto-more').locator('summary').click(); await page.getByTestId('ps-auto-amount').fill('10'); await page.getByTestId('ps-auto-amount').fill(''); await page.getByTestId('ps-auto-amount').fill('100'); await page.getByTestId('ps-auto-save').click()
  await expect(page.getByTestId('ps-auto-list')).toContainText('only from a total of AED 100')
  await page.getByTestId(`ps-auto-${SHIP}`).scrollIntoViewIfNeeded(); await shot(page, '06-the-list'); expect(await wide(page)).toBeLessThanOrEqual(0)
  // switched off, changed and taken out from the list
  await page.getByTestId('ps-auto-edit-Ask the customer for the payment').click(); await page.getByTestId('ps-auto-more').locator('summary').click(); await page.getByTestId('ps-auto-off').check(); await page.getByTestId('ps-auto-save').click()
  await expect(page.getByTestId('ps-auto-Ask the customer for the payment')).toContainText('Off'); await page.getByTestId('ps-auto-del-Ask the customer for the payment').click(); await none(page, 'ps-auto-Ask the customer for the payment')
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Automatic tasks'); await shot(page, '07-publish'); await page.getByTestId('ps-publish-save').click()
  await expect.poll(async () => (await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === 'pt-sales').live.definition.automations?.length ?? 0, { timeout: 15_000 }).toBe(3)
  await page.getByTestId('ps-versions').click(); await expect(page.getByTestId('ps-version-list')).toContainText(`Automatic task: ${SHIP}`); await shot(page, '08-versions')
})

test('Sales, HR and Warehouse: nobody else sees the tasks, and the counts are right', async ({ page }) => {
  await signIn(page, 'layla'); SERVICE = `SRV-${Date.now() % 100000}`
  await api(page, 'post', '/items', { brand: 'Generic', sku: SERVICE, name: `Site visit ${SERVICE}`, uom: 'PCS', kind: 'service', salePrice: '300' })
  so = await order(page, 'WH-SHJ', 5); small = await order(page, 'WH-SHJ', 1)
  svc = await api(page, 'post', '/sales-orders', { customerId: 'c1', wh: 'WH-SHJ', lines: [{ sku: SERVICE, qty: 2, unitPrice: '300' }] }); if (svc.status === 'draft') await api(page, 'post', `/sales-orders/${svc.id}/confirm`, {})
  await signIn(page, 'yousuf'); await waits(page, so.docNo); await waits(page, small.docNo); await waits(page, svc.docNo, 0)
  for (const who of ['aisha', 'mariam']) { await signIn(page, who); expect((await open(page)).filter(t => [so.docNo, small.docNo, svc.docNo].includes(t.docNo))).toEqual([]); await todo(page); await shot(page, `09-${who}-nothing-to-do`); await expect(page.getByText('Nothing to do')).toBeVisible() }
})

test('Warehouse: the bell opens the To do list, the draft opens from there, and the task closes itself once it is submitted', async ({ page }) => {
  await signIn(page, 'yousuf'); await page.getByTestId('notif-btn').click(); await expect(page.getByTestId('notif-proc').filter({ hasText: so.docNo }).first()).toBeVisible(); await shot(page, '10-bell')
  await page.getByTestId('notif-proc').filter({ hasText: so.docNo }).first().getByRole('button').first().click()
  await expect(page.getByTestId('pa-tab-todo')).toHaveAttribute('aria-selected', 'true'); await expect(page.getByTestId(`todo-row-${so.docNo}`)).toContainText(SHIP); await shot(page, '11-to-do'); await none(page, 'pa-doc', 'pa-branch')
  await page.getByTestId('pa-find').fill(so.docNo); await expect(page.getByTestId(`todo-row-${small.docNo}`)).toHaveCount(0); await page.getByTestId('pa-find').fill('')
  await page.getByTestId(`todo-draft-${so.docNo}`).click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); await expect(page.getByTestId('pdraft-lines')).toContainText('MCB-32'); await shot(page, '12-prepared-draft')
  await page.getByTestId('pdraft-submit').click(); await expect.poll(async () => (await open(page)).some(t => t.docNo === so.docNo), { timeout: 20_000 }).toBe(false)
  await todo(page); await none(page, `todo-row-${so.docNo}`); await page.getByTestId('todo-closed').click(); await expect(page.getByTestId(`todo-row-${so.docNo}`)).toContainText('Closed by itself'); await none(page, `todo-done-${so.docNo}`, `todo-draft-${so.docNo}`); await shot(page, '13-done-lately')
})

test('Warehouse: a task is marked done with a note, and leaves the list; the order stays as it is', async ({ page }) => {
  await signIn(page, 'yousuf'); await todo(page); await page.getByTestId(`todo-done-${small.docNo}`).click(); await page.getByTestId('todo-note').fill('Customer collects it on Monday'); await shot(page, '14-mark-done')
  await page.getByTestId('todo-save').click(); await none(page, `todo-row-${small.docNo}`); await page.getByTestId('todo-closed').click()
  await expect(page.getByTestId(`todo-row-${small.docNo}`)).toContainText('Customer collects it on Monday'); await expect(page.getByTestId(`todo-row-${small.docNo}`)).toContainText('Yousuf')
})

test('Finance: the invoice of the delivery is prepared, and the services order asks for its invoice; the menu counts both', async ({ page }) => {
  await signIn(page, 'arjun'); await waits(page, svc.docNo); await expect.poll(async () => (await open(page)).filter(t => t.title === BILL).length, { timeout: 40_000 }).toBeGreaterThan(0)
  await todo(page); const row = page.locator('[data-testid^="todo-row-"]').filter({ hasText: BILL }).first(); await expect(row).toBeVisible(); await expect(page.getByTestId(`todo-row-${svc.docNo}`)).toContainText('Invoice the order'); await shot(page, '15-finance')
  await row.locator('[data-testid^="todo-doc-DN"]').click(); await expect(page.locator('.drawer').last()).toContainText(so.docNo); await shot(page, '15b-delivery-note'); await todo(page)
  await row.locator('[data-testid^="todo-draft-"]').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); await expect(page.getByTestId('pdraft-amount')).toContainText('315'); await shot(page, '16-invoice-draft')
  await page.getByTestId('pdraft-submit').click(); await expect.poll(async () => (await open(page)).filter(t => t.title === BILL).length, { timeout: 20_000 }).toBe(0)
})

test('Owner: what PROfixs did, a branch with its own list, and no such section for a department or for customers and items', async ({ page }) => {
  await signIn(page, 'layla'); await setup(page); await page.getByTestId('ps-auto-log').click(); await expect(page.getByTestId(`ps-auto-run-${so.docNo}`)).toContainText('Closed by itself'); await expect(page.getByTestId(`ps-auto-run-${small.docNo}`)).toContainText('Done'); await shot(page, '17-what-profixs-did')
  await page.keyboard.press('Escape'); await page.getByTestId('ps-flow-masters').click(); await none(page, 'ps-auto-new'); await page.getByTestId('ps-flow-sales').click()
  // an earlier file may have given Abu Dhabi its own setup already: open that one, otherwise make it
  const had = (await page.getByTestId('ps-scope').locator('option').allInnerTexts()).find(x => x.includes('Branch: Abu Dhabi'))
  if (had) await page.getByTestId('ps-scope').selectOption({ label: had })
  else { await page.getByTestId('ps-scope').selectOption('+'); await page.getByTestId('ps-scope-branch').selectOption({ label: 'Abu Dhabi' }); await page.getByTestId('ps-scope-save').click() }
  await expect(page.getByTestId('ps-scope')).toContainText('Branch: Abu Dhabi')
  await expect(page.getByTestId('ps-auto-from')).toContainText('These come from the company setup.'); await page.getByTestId(`ps-auto-del-${BILL}`).click(); await expect(page.getByTestId('ps-auto-from')).toContainText('its own automatic tasks'); await page.getByTestId('ps-auto-from').scrollIntoViewIfNeeded(); await shot(page, '18-branch-own-list')
  await page.getByTestId('ps-auto-company').click(); await expect(page.getByTestId(`ps-auto-${BILL}`)).toBeVisible(); await expect(page.getByTestId('ps-auto-from')).toContainText('These come from the company setup.')
})

test('Phone, Arabic and dark: the list and the form fit', async ({ page }) => {
  await signIn(page, 'layla'); const o = await order(page, 'WH-SHJ', 3); await signIn(page, 'yousuf'); await waits(page, o.docNo)
  await page.setViewportSize({ width: 390, height: 844 }); await todo(page); await expect(page.getByTestId(`todo-row-${o.docNo}`)).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '19-phone-to-do')
  await page.setViewportSize({ width: 1280, height: 900 }); const prefs = (v: Row) => page.evaluate(x => { const p = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); localStorage.setItem('qanat.prefs', JSON.stringify({ ...p, ...x })) }, v)
  await prefs({ lang: 'ar' }); await todo(page); await shot(page, '20-arabic-to-do'); expect(await wide(page)).toBeLessThanOrEqual(0)
  await signIn(page, 'layla'); await prefs({ lang: 'ar' }); await setup(page); await page.getByTestId('ps-auto-new').click(); await shot(page, '21-arabic-form'); await page.setViewportSize({ width: 390, height: 844 }); await shot(page, '22-phone-form'); expect(await wide(page)).toBeLessThanOrEqual(0)
  await prefs({ lang: 'en' })
})
