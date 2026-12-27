import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, openRow, post, shot, signIn, toast, uniq, type Row } from './acceptance-helpers'
import { fullDetails } from './party-helpers'

/* Settings › Sales & Stock Controls (UAT, 26 Dec: "This step is not connected to the server yet, so it was not saved"). */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), NAME = `Slow Payer ${n}`, WH = 'WH-DXB-MAIN', PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
const USUAL = { bottomPrice: 'block', creditDays: 'off', graceDays: 0, maxLineDiscount: 100, customerRisk: 'warn', creditLimit: 'hold', negativeStock: 'block' }
const put = async (page: Page, c: object) => { const r = await page.request.put('/api/company/controls', { data: c }); expect(r.status(), await r.text()).toBe(200) }
const open = async (page: Page) => { await go(page, '/#/settings/controls'); await expect(page.getByTestId('ctl-bottomPrice')).toBeVisible() }
const saved = async (page: Page) => { await expect(toast(page)).toContainText('Control saved'); await expect(page.locator('.toast', { hasText: 'not connected' })).toHaveCount(0) }
let cust: Row
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await put(page, USUAL)
  cust = await post(page, '/customers', { name: NAME, ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditDays: 0, creditLimit: '100000' })
  await post(page, '/sales-invoices', { customerId: cust.id, wh: WH, date: day(-20), lines: [{ sku: 'LED-12', qty: 1 }] })
  await page.close()
})
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await signIn(page, 'layla'); await put(page, USUAL); await page.close() })

test('Owner: every choice on the screen saves and is still there after a reload', async ({ page }) => {
  await signIn(page, 'layla'); await open(page); await shot(page, 'ctl-01-owner-as-it-opens')
  for (const [k, vals] of Object.entries({ bottomPrice: ['warn', 'off', 'block'], negativeStock: ['allow', 'block'], creditLimit: ['block', 'warn', 'off', 'hold'], creditDays: ['block', 'warn', 'off', 'hold'], customerRisk: ['block', 'off', 'warn'] })) for (const v of vals) {
    await page.getByTestId(`ctl-${k}-${v}`).click(); await saved(page)
    await expect(page.getByTestId(`ctl-${k}-${v}`)).toHaveAttribute('aria-pressed', 'true')
    expect((await get<{ controls: Row }>(page, '/company')).controls[k]).toBe(v)
  }
  await page.reload(); await expect(page.getByTestId('ctl-creditDays-hold')).toHaveAttribute('aria-pressed', 'true')
})

test('Owner: the two numbers save with their own button, shown only while there is something to save', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  for (const [id, bad, good] of [['ctl-grace', '2.5', '15'], ['ctl-maxdisc', '101', '10']] as const) {
    const box = page.getByTestId(id), save = page.getByTestId(`${id}-save`)
    await expect(save).toHaveCount(0); await box.fill(bad); await expect(save).toBeDisabled()
    await box.fill(good); await shot(page, `ctl-02-${id}-typed`); await save.click(); await saved(page); await expect(save).toHaveCount(0); await expect(box).toHaveValue(good)
  }
  await page.reload(); await expect(page.getByTestId('ctl-grace')).toHaveValue('15'); await expect(page.getByTestId('ctl-maxdisc')).toHaveValue('10')
  await shot(page, 'ctl-03-owner-saved')
  await page.setViewportSize(PHONE); await open(page); await shot(page, 'ctl-04-phone-top')
  for (const id of ['ctl-bottomPrice', 'ctl-negativeStock', 'ctl-creditLimit', 'ctl-creditDays', 'ctl-customerRisk', 'ctl-grace-row', 'ctl-maxdisc-row']) {
    const r = await page.getByTestId(id).evaluate(e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, w: innerWidth, s: document.documentElement.scrollWidth } })
    expect(r.l, id).toBeGreaterThanOrEqual(0); expect(r.r, id).toBeLessThanOrEqual(r.w + 1); expect(r.s, id).toBeLessThanOrEqual(r.w + 1)
    for (const b of await page.getByTestId(id).locator('button').all()) { const x = (await b.boundingBox())!; expect(x.x + x.width, id).toBeLessThanOrEqual(PHONE.width) }
  }
  await page.getByTestId('ctl-creditLimit').evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, 'ctl-05-phone-middle')
  await page.getByTestId('ctl-grace').fill('16'); await page.getByTestId('ctl-maxdisc-row').scrollIntoViewIfNeeded(); await shot(page, 'ctl-06-phone-numbers')
})

test('Sales: a line discount above the highest is refused in plain words, and the order says the limit', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('so-customer').selectOption(cust.id); await page.getByTestId('line-add-item').first().selectOption('LED-12')
  await expect(drawer(page)).toContainText('Line discounts up to 10% are allowed')
  await expect(page.getByTestId('so-credit-check')).toContainText('The order will wait for Finance to release it'); await shot(page, 'ctl-07-sales-order-warned')
  await page.getByTestId('disc-LED-12').fill('25'); await page.getByTestId('so-save').click()
  await expect(page.locator('.toast-err')).toContainText('above the highest allowed, 10%'); await shot(page, 'ctl-08-sales-discount-refused')
  await page.getByTestId('disc-LED-12').fill('5'); await page.getByTestId('so-save').click(); await expect(page.getByTestId('so-submit')).toBeVisible()
  await page.getByTestId('so-submit').click(); await expect(toast(page)).toContainText('credit hold'); await shot(page, 'ctl-09-sales-order-held')
})

test('Finance: releases the held order; after Warn only the next order goes ahead and says why to watch it', async ({ page }) => {
  await signIn(page, 'arjun')
  const held = (await get<Row[]>(page, '/sales-orders')).find(o => o.customerId === cust.id && o.creditHeld)!
  await openRow(page, '/#/sales/orders', held.docNo); await shot(page, 'ctl-10-finance-release')
  await post(page, `/sales-orders/${held.id}/confirm`, { release: 'Cheque received' })
  await signIn(page, 'layla'); await put(page, { creditDays: 'warn' })
  await signIn(page, 'aisha'); const so = await post(page, '/sales-orders', { customerId: cust.id, wh: WH, lines: [{ sku: 'LED-12', qty: 1 }] })
  await openRow(page, '/#/sales/orders', so.docNo); await page.getByTestId('so-submit').click()
  await expect(toast(page)).toContainText('confirmed'); await expect(toast(page)).toContainText('past their credit days'); await shot(page, 'ctl-11-sales-order-warning')
  await signIn(page, 'layla'); await put(page, { creditDays: 'block' })
  await signIn(page, 'aisha'); const no = await post(page, '/sales-orders', { customerId: cust.id, wh: WH, lines: [{ sku: 'LED-12', qty: 1 }] })
  await openRow(page, '/#/sales/orders', no.docNo); await page.getByTestId('so-submit').click()
  await expect(page.locator('.toast-err')).toContainText('Collect the payment first'); await shot(page, 'ctl-12-sales-order-refused')
})

test('Process Setup shows the same credit rule; roles without the settings right cannot change a control', async ({ page }) => {
  await signIn(page, 'layla'); await put(page, { creditLimit: 'warn' }); await go(page, '/#/settings/process')
  await expect(page.getByTestId('ps-rule-creditLimit')).toHaveValue('warn'); await page.getByTestId('ps-rule-creditLimit').scrollIntoViewIfNeeded(); await shot(page, 'ctl-13-process-setup')
  for (const who of ['arjun', 'aisha', 'yousuf']) {
    await signIn(page, who); expect((await page.request.put('/api/company/controls', { data: { graceDays: 3 } })).status(), who).toBe(403)
    await go(page, '/#/settings/controls'); await expect(page.locator('main, #main').first()).toBeVisible()
    for (const b of await page.locator('[data-testid^="ctl-"] button').all()) await expect(b).toBeDisabled()
    await shot(page, `ctl-14-${who}`)
  }
  await page.setViewportSize(DESK)
})

test('Items list: a reorder level typed in the list saves; a role that cannot edit items does not get the box', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/inventory/items')
  const was = String((await get(page, '/items/LED-12')).reorderLevel)
  const set = async (v: string) => {
    await page.getByTestId('edit-reorder-LED-12-btn').first().dispatchEvent('click')
    await page.getByTestId('edit-reorder-LED-12').first().fill(v); await page.getByTestId('edit-reorder-LED-12').first().press('Enter')
    await expect(toast(page)).toContainText('reorder level updated')
    await expect.poll(async () => Number((await get(page, '/items/LED-12')).reorderLevel)).toBe(Number(v))
  }
  await set('41'); await shot(page, 'ctl-15-items-reorder'); await set(String(Number(was)))
  await signIn(page, 'aisha'); await go(page, '/#/inventory/items'); await expect(page.getByTestId('edit-reorder-LED-12-btn')).toHaveCount(0)
})

test('Country & Compliance: a country that is not built says so, and pressing it raises no error', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [name, size] of [['desktop', DESK], ['phone', PHONE]] as const) {
    await page.setViewportSize(size); await go(page, '/#/settings/country')
    await expect(page.getByTestId('country-ae')).toHaveAttribute('aria-checked', 'true'); await expect(page.getByTestId('country-ae')).toContainText('Full pack')
    for (const c of ['sa', 'om', 'qa', 'in', 'gb', 'other']) { const b = page.getByTestId(`country-${c}`); await expect(b).toBeDisabled(); await expect(b).toContainText('Not available yet') }
    await page.getByTestId('country-sa').click({ force: true }); await expect(page.locator('.toast')).toHaveCount(0)
    await expect(page.getByTestId('country-ready')).toBeVisible(); await shot(page, `ctl-16-country-${name}`)
  }
})
