import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio (23 Dec): a supplier bill that does not match its order or its receipts, and a cost over the year's budget, wait for
   approval. The Owner sets both from Ready-made; Finance enters them; the Owner sees by how much and decides. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Row { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // this file is about the draft that waits
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200) }
const call = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const publishApi = async (page: Page, definition: object, tpl: string) => { await page.request.get('/api/process/setup'); await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: 'test setup' }) }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const drawer = (page: Page) => page.locator('.drawer').last()
const studio = async (page: Page, flow: 'purchase' | 'books') => { await page.setViewportSize({ width: 1280, height: 1100 }); await page.goto('/#/settings/process'); await page.reload(); await page.getByTestId(`ps-flow-${flow}`).click() }
const publish = async (page: Page, note: string) => { await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill(note); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-live-note')).toContainText(note) }
/** An order for ten, all received unless said otherwise. */
const order = async (page: Page, received = 10) => {
  await as(page, 'layla'); const po = await call(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] })
  if (po.status === 'draft') await call(page, `/purchase-orders/${po.id}/confirm`)
  if (received) await call(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: received }] })
  return po
}
/** Finance opens the bill of an order and gives the supplier's price. */
const openBill = async (page: Page, po: Row, ref: string, price: string) => {
  await signIn(page, 'arjun'); await page.setViewportSize({ width: 1280, height: 1000 }); await page.keyboard.press('F9')
  const opt = await page.getByTestId('bill-po').locator('option', { hasText: po.docNo }).getAttribute('value'); await page.getByTestId('bill-po').selectOption(opt!)
  await page.getByTestId('bill-ref').fill(ref); await page.getByTestId('bill-po-price-MCB-32').fill(price)
}
test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); await publishApi(page, {}, 'pt-purchase'); await publishApi(page, {}, 'pt-books'); await page.close() })

test('Owner sets it from Ready-made and tries it; Finance enters a dearer bill, it waits with the reason; the Owner approves; Finance posts it once', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, {}, 'pt-purchase')
  await signIn(page, 'layla'); await studio(page, 'purchase')
  await page.getByTestId('ps-open-bill').click(); await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-match')).toBeVisible(); await expect(page.getByTestId('ready-budget')).toBeVisible(); await shot(page, '2j-01-ready-made-for-a-bill')
  await page.getByTestId('ready-match').click(); await page.getByTestId('ready-pct').fill('3'); await page.getByTestId('ready-w1').selectOption('r:owner'); await shot(page, '2j-02-how-much-and-who'); await page.getByTestId('ready-add').click()
  await page.getByTestId('ps-rule-edit-Bill does not match').click(); await expect(page.getByTestId('ps-when-0')).toBeVisible(); await page.getByTestId('ps-when-0').scrollIntoViewIfNeeded(); await shot(page, '2j-03-the-rule-it-makes'); await page.getByTestId('ps-rule-save').click()
  await publish(page, 'Check supplier bills')
  await page.getByTestId('ps-test').click(); await page.getByTestId('ps-t-price-over').fill('8'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toContainText('price over the purchase order by 8% is above 3%'); await page.getByTestId('ps-t-result').scrollIntoViewIfNeeded(); await shot(page, '2j-04-test-a-document')
  await page.getByTestId('ps-t-price-over').fill('2'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).not.toContainText('price over'); await page.getByTestId('ps-t-off-order').check(); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toContainText('has a line that is not on a purchase order')

  const ref = `MATCH-${Date.now() % 1000000}`, po = await order(page)
  await openBill(page, po, ref, '33'); await shot(page, '2j-05-finance-enters-a-dearer-price'); await page.getByTestId('bill-save').click()
  await expect(page.getByTestId('pdraft-submit')).toBeVisible(); const no = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
  await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toContainText('price over the purchase order by 10% is above 3%'); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await shot(page, '2j-06-it-waits-and-says-why')
  const bills = async () => ((await (await page.request.get('/api/purchase-bills')).json()) as Row[]).filter(b => b.supplierInvoiceNo === ref).length
  expect(await bills()).toBe(0)

  for (const who of ['aisha', 'yousuf', 'mariam']) { await signIn(page, who); await page.goto('/#/reports/approvals'); await page.reload(); await expect(page.getByTestId(`pa-row-${no}`)).toHaveCount(0) }
  await signIn(page, 'layla'); await page.goto('/#/reports/approvals'); await page.reload(); await expect(page.getByTestId(`pa-row-${no}`)).toContainText('price over the purchase order by 10%'); await shot(page, '2j-07-owner-my-tasks')
  await page.getByTestId(`pa-open-${no}`).click(); await page.getByTestId('proc-approve').click(); await expect(page.getByTestId('proc-approve')).toHaveCount(0)
  await signIn(page, 'arjun'); await page.goto('/#/reports/approvals'); await page.getByTestId('pa-tab-sent').click(); await page.getByTestId(`pa-open-${no}`).click(); await page.getByTestId('pdraft-submit').click(); await expect.poll(bills).toBe(1); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0); await shot(page, '2j-08-finance-posted-it')
})

test('a bill at the order price is posted by Submit alone', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, { approvals: [{ id: 'm', name: 'Bill does not match', gate: 'bill.post', active: true, conditions: {}, when: { join: 'any', items: [{ field: 'billPriceOver', op: 'gt', value: 3 }, { field: 'billAhead', op: 'yes' }, { field: 'billOffOrder', op: 'yes' }] }, levels: [{ name: '', need: 'any', roles: ['owner'], users: [] }] }] }, 'pt-purchase')
  const ref = `SAME-${Date.now() % 1000000}`, po = await order(page, 6)
  await openBill(page, po, ref, '30'); await page.getByTestId('bill-save').click(); await page.getByTestId('pdraft-submit').click()
  await expect.poll(async () => ((await (await page.request.get('/api/purchase-bills')).json()) as Row[]).filter(b => b.supplierInvoiceNo === ref).length).toBe(1); await shot(page, '2j-09-a-matching-bill-is-posted')
})

test('over budget: a journal that goes past the year’s budget waits for the Owner; phone and Arabic fit', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, {}, 'pt-books'); const year = String(new Date().getFullYear())
  await call(page, '/budgets', { year, cc: 'all', lines: [{ account: '6100', amount: 1 }] }, 'put')
  await signIn(page, 'layla'); await studio(page, 'books'); await page.getByTestId('ps-open-journal').click(); await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-match')).toHaveCount(0); await page.getByTestId('ready-budget').click(); await expect(page.getByTestId('ready-pct')).toHaveValue('100'); await page.getByTestId('ready-w1').selectOption('r:owner'); await shot(page, '2j-10-over-budget'); await page.getByTestId('ready-add').click(); await publish(page, 'Stay in budget')
  await signIn(page, 'arjun'); await page.goto('/#/finance/journal'); await page.getByTestId('journal-new').click(); const d = drawer(page)
  await d.getByTestId('jv-memo').fill('Shop rent, December'); await d.getByRole('combobox', { name: 'Account line 1' }).selectOption('6100'); await d.getByTestId('jv-dr-0').fill('1200'); await d.getByRole('combobox', { name: 'Account line 2' }).selectOption('2300'); await d.getByTestId('jv-cr-1').fill('1200'); await d.getByTestId('jv-save').click()
  await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toContainText(/budget used [\d.]+% is above 100%/); const no = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!; await shot(page, '2j-11-journal-over-budget-waits')
  await signIn(page, 'layla'); await page.goto('/#/reports/approvals'); await page.reload(); await expect(page.getByTestId(`pa-row-${no}`)).toContainText('budget used')
  for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 1000 }); await page.getByTestId(`pa-row-${no}`).scrollIntoViewIfNeeded(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, `2j-12-phone-${w}`) }
  await page.setViewportSize({ width: 1280, height: 1000 }); await page.getByTestId(`pa-row-${no}`).getByRole('button', { name: /reject/i }).click(); await page.locator('textarea').last().fill('Next year'); await page.locator('.modal, [role=dialog]').last().getByRole('button', { name: /reject/i }).click(); await expect(page.getByTestId(`pa-row-${no}`)).toHaveCount(0)
  await page.goto('/'); await page.getByTestId('lang-toggle').click(); await studio(page, 'books'); await page.getByTestId('ps-open-journal').click(); await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-budget')).toContainText('تجاوز الميزانية'); await shot(page, '2j-13-arabic')
  await as(page, 'layla'); await call(page, '/budgets', { year, cc: 'all', lines: [{ account: '6100', amount: 0 }] }, 'put')
})
