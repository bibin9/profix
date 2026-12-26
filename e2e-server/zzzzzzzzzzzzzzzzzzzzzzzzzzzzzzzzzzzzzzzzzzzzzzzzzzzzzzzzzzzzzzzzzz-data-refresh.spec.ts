import { test, expect, type Browser, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { seedGridDocs } from './grid-seed'

/* The round Refresh button on every screen and form (22 Dec request): "if we add anything on the new tab it will reflect
   automatically or refreshing ... it should refresh the loaded data only, don't change any data already typed".
   1. a customer added in another tab is in the open invoice's list by itself, and nothing typed on the invoice moves;
   2. the same for a tab that was out of view: it reads again when the person comes back to it;
   3. what another person added is there after pressing Refresh, on a form and on a list with its search kept;
   4. a bill matched to a purchase order keeps the quantity and price typed on its lines;
   5. no connection, or a session that ended: it says so and what was typed is kept;
   6. the document still asks before it is closed, and a failed or repeated press does no harm;
   7. every role, Arabic and phone: the button is there, works, and the page never reloads;
   8. each screen shows one Refresh, also in full screen and on a phone's Home;
   9. a saved draft opened to edit, and a posted invoice opened to amend, keep what was changed on them. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/refresh-${name}.png` }) }
type Marked = { __sameLoad?: number }
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  page.on('pageerror', e => { throw e })
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => { (window as unknown as Marked).__sameLoad = 1 })
}
const go = async (page: Page, hash: string) => { await page.evaluate(h => { location.hash = `#/${h}` }, hash); await expect(page.locator('main h1').first()).toBeVisible() }
/** the page was never loaded again since signing in */
const sameLoad = async (page: Page) => expect(await page.evaluate(() => (window as unknown as Marked).__sameLoad), 'the page was not reloaded').toBe(1)
/** everything a person can fill in on the top panel, as it stands */
const typed = (page: Page) => page.locator('.drawer').last().evaluate(d => [...d.querySelectorAll<HTMLInputElement>('input, textarea, select')].filter(e => e.offsetParent).map(e => `${e.dataset.testid || e.getAttribute('aria-label') || e.placeholder || e.tagName}=${e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value}`))
const press = async (page: Page, id = 'panel-refresh') => {
  await page.getByTestId(id).last().click()
  await expect(page.getByTestId(id).last()).toHaveClass(/done/, { timeout: 15_000 })
}
const uniq = () => String(Date.now()).slice(-7)
/** an invoice part-way through: customer, warehouse, two lines, typed quantities, a price and discounts */
const halfInvoice = async (page: Page) => {
  await go(page, 'sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12'); await addItem(page, 'CBL-25')
  await page.getByTestId('qty-LED-12').fill('7')
  await page.getByTestId('qty-CBL-25').fill('2.5')
  await page.getByTestId('amt-LED-12').fill('19.75')
  await page.getByTestId('disc-CBL-25').fill('4')
  await page.getByTestId('so-discount').fill('3.5')
  await page.waitForTimeout(500)
}
/** a customer added on the screen, as a person does it */
const addCustomer = async (page: Page, name: string) => {
  await go(page, 'masters/customers')
  await page.getByRole('button', { name: /New customer/ }).first().click()
  const d = page.locator('.drawer').last()
  await d.getByTestId('party-name').fill(name)
  await d.getByTestId('party-address').fill('Al Quoz 3')
  await d.getByTestId('party-phone').fill('501234567')
  await d.getByTestId('party-contact').fill('Test Contact'); await d.getByTestId('party-email').fill('contact@customer.example')
  await d.getByTestId('party-vat-status').selectOption('unregistered')
  if (await d.getByTestId('party-trade-licence').count()) await d.getByTestId('party-trade-licence').fill(`TL-${uniq()}`)
  await d.getByTestId('party-licence-expiry').fill('2099-06-30')
  await d.getByTestId('party-save').click()
  await expect(page.locator('.toast').last()).toContainText(name)
}
/** a second person, on their own computer */
const asOwner = async (browser: Browser) => {
  const c = await browser.newContext({ baseURL: 'http://localhost:4100' })
  expect((await c.request.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })).ok()).toBe(true)
  return { add: async (path: string, data: object) => { const r = await c.request.post('/api' + path, { data }); expect(r.ok(), await r.text()).toBe(true); return r.json() as Promise<{ id: string; docNo: string }> }, close: () => c.close() }
}
const option = (page: Page, id: string, text: string) => page.getByTestId(id).last().locator('option', { hasText: text })

test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })

test('1. a customer added in another tab is in the open invoice by itself; everything typed on the invoice stays', async ({ page, context }) => {
  const name = `Tab Customer ${uniq()}`
  await signIn(page, 'layla'); await halfInvoice(page)
  const before = await typed(page)
  await expect(option(page, 'so-customer', name)).toHaveCount(0)
  await shot(page, '01-invoice-typed-before')
  const tab = await context.newPage()
  await tab.goto('/'); await expect(tab.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await addCustomer(tab, name)
  await shot(tab, '02-customer-saved-in-other-tab')
  await expect(option(page, 'so-customer', name), 'there without pressing anything').toHaveCount(1, { timeout: 15_000 })
  expect(await typed(page)).toEqual(before)
  await sameLoad(page)
  await page.bringToFront()
  await shot(page, '03-invoice-kept-new-customer-ready')
  // and it can be picked and used
  await page.getByTestId('so-customer').selectOption({ label: await option(page, 'so-customer', name).innerText() })
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('7')
  await expect(page.getByTestId('amt-LED-12')).toHaveValue('19.75')
  await shot(page, '04-new-customer-picked')
})

test('2. a tab out of view reads again when the person comes back to it', async ({ page, context }) => {
  const name = `Later Customer ${uniq()}`
  await signIn(page, 'aisha'); await halfInvoice(page)
  const before = await typed(page)
  const view = (v: string) => page.evaluate(s => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s }); document.dispatchEvent(new Event('visibilitychange')) }, v)
  await view('hidden')
  const tab = await context.newPage()
  await tab.goto('/'); await expect(tab.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await addCustomer(tab, name)
  await page.waitForTimeout(2500)
  await expect(option(page, 'so-customer', name), 'nothing is read while it is out of view').toHaveCount(0)
  await view('visible')
  await expect(option(page, 'so-customer', name)).toHaveCount(1, { timeout: 15_000 })
  expect(await typed(page)).toEqual(before); await sameLoad(page)
})

test('3. what another person added is there after Refresh: on a form, and on a list with its search kept', async ({ page, browser }) => {
  const n = uniq(), other = await asOwner(browser)
  await signIn(page, 'arjun')
  await go(page, 'procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption('s1'); await addItem(page, 'CBL-25'); await page.getByTestId('qty-CBL-25').fill('11'); await page.waitForTimeout(500)
  const before = await typed(page)
  await other.add('/suppliers', { name: `Other Supplier ${n}`, phone: '+971 6 555 0102', city: 'Dubai' })
  await expect(option(page, 'po-supplier', `Other Supplier ${n}`)).toHaveCount(0)
  await press(page)
  await expect(option(page, 'po-supplier', `Other Supplier ${n}`)).toHaveCount(1)
  expect(await typed(page)).toEqual(before)
  await shot(page, '05-purchase-order-refreshed')
  // it still asks before closing: a refresh does not make the order look saved
  await page.getByTestId('drawer-close').last().click()
  await expect(page.getByTestId('discard-yes')).toBeVisible()
  await shot(page, '06-still-asks-before-closing')
  await page.getByTestId('discard-yes').click()
  await go(page, 'masters/suppliers')
  const search = page.getByTestId('grid-search')
  await search.fill(`Second Supplier ${n}`)
  await expect(page.getByRole('row', { name: new RegExp(`Second Supplier ${n}`) })).toHaveCount(0)
  await other.add('/suppliers', { name: `Second Supplier ${n}`, phone: '+971 6 555 0103', city: 'Dubai' })
  await press(page, 'screen-refresh')
  await expect(page.getByRole('row', { name: new RegExp(`Second Supplier ${n}`) }).first()).toBeVisible()
  await expect(search).toHaveValue(`Second Supplier ${n}`)
  await sameLoad(page); await shot(page, '07-list-refreshed-search-kept')
  await other.close()
})

test('4. a bill matched to a purchase order keeps the part quantity and price typed on its lines', async ({ page, browser }) => {
  const other = await asOwner(browser)
  const po = await other.add('/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'CBL-25', qty: '12', unitPrice: '4' }, { sku: 'LED-12', qty: '5', unitPrice: '9' }] })
  await other.add(`/purchase-orders/${po.id}/confirm`, {})
  await other.add(`/purchase-orders/${po.id}/receive`, {})
  await signIn(page, 'arjun')
  await go(page, 'procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).locator('td').first().click()
  await page.getByTestId('po-bill').click()
  const lines = page.getByTestId('bill-po-lines')
  await expect(lines).toBeVisible()
  await lines.locator('input[type=number]').nth(0).fill('5'); await lines.locator('input[type=number]').nth(1).fill('4.25')
  await page.waitForTimeout(400)
  const before = await typed(page)
  await press(page); await page.waitForTimeout(600)
  expect(await typed(page)).toEqual(before)
  await expect(lines.locator('input[type=number]').nth(0)).toHaveValue('5'); await expect(lines.locator('input[type=number]').nth(1)).toHaveValue('4.25')
  await sameLoad(page); await shot(page, '08-bill-from-order-typed-lines-kept')
  await other.close()
})

test('5. no connection, then a session that ended: it says so and keeps what was typed', async ({ page }) => {
  await signIn(page, 'layla'); await halfInvoice(page)
  const before = await typed(page)
  await page.route('**/api/**', r => r.abort())
  await page.getByTestId('panel-refresh').click()
  await expect(page.locator('.toast').last()).toContainText('What you typed is kept')
  expect(await typed(page)).toEqual(before)
  await shot(page, '09-no-connection-typing-kept')
  await page.unroute('**/api/**')
  await press(page); expect(await typed(page)).toEqual(before)
  await page.context().clearCookies()
  await page.getByTestId('panel-refresh').click()
  await expect(page.getByTestId('login-password')).toBeVisible()
  await shot(page, '10-session-ended-sign-in')
  if (await page.getByTestId('login-email').isEditable()) await page.getByTestId('login-email').fill('layla@marwacoast.example')
  await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('login-password')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByTestId('amt-LED-12')).toHaveValue('19.75')
  expect(await typed(page)).toEqual(before)
  await shot(page, '11-signed-in-again-typing-kept')
})

test('6. pressing it many times reads once at a time and leaves the form as it was', async ({ page }) => {
  await signIn(page, 'layla'); await halfInvoice(page)
  const before = await typed(page)
  let reads = 0
  page.on('request', r => { if (/\/api\/auth\/me(\?|$)/.test(r.url())) reads++ })
  await page.getByTestId('panel-refresh').evaluate((b: HTMLButtonElement) => { for (let i = 0; i < 8; i++) b.click() })
  await expect(page.getByTestId('panel-refresh')).toHaveClass(/done/, { timeout: 15_000 })
  expect(reads).toBe(1)
  expect(await typed(page)).toEqual(before); await sameLoad(page)
})

const roles = [['layla', 'sales/invoices'], ['aisha', 'sales/quotations'], ['arjun', 'procurement/orders'], ['yousuf', 'inventory/transfers'], ['mariam', 'reports/home']] as const
for (const [who, hash] of roles) for (const [lang, w] of [['en', 1440], ['ar', 1280], ['en', 390]] as const) test(`7. ${who}, ${lang === 'ar' ? 'Arabic' : 'English'}, ${w} px: Refresh is there, works, and nothing runs off the screen`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: w < 500 ? 844 : 900 })
  await signIn(page, who, lang); await go(page, hash)
  const id = await page.getByTestId('screen-refresh').isVisible() ? 'screen-refresh' : 'home-refresh'
  const box = (await page.getByTestId(id).boundingBox())!
  expect(box.x >= 0 && box.x + box.width <= w, 'in view').toBe(true)
  if (id === 'screen-refresh') await press(page, id); else await page.getByTestId(id).click()
  await sameLoad(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, `12-${who}-${lang}-${w}`)
  const add = page.locator('main button:visible').filter({ hasText: /^\s*(New|جديد|.*جديد)/ }).first()
  if (who === 'mariam' || !(await add.count())) return
  await add.click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  const a = await typed(page)
  await press(page); expect(await typed(page)).toEqual(a); await sameLoad(page)
  await shot(page, `13-${who}-${lang}-${w}-form`)
})

for (const [who, w] of [['layla', 1440], ['layla', 390], ['aisha', 1440], ['arjun', 1440], ['yousuf', 390], ['mariam', 1440]] as const) test(`8. ${who}, ${w} px: every screen shows one Refresh`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: w < 500 ? 844 : 900 })
  await signIn(page, who)
  const count = () => page.locator('button.refresh-round:visible, button:visible:has(svg.lucide-refresh-cw):not(.refresh-round)').evaluateAll(bs => bs.map(b => (b as HTMLElement).dataset.testid || b.textContent?.trim() || '?'))
  await expect(page.getByTestId('home-page')).toBeVisible()
  expect(await count(), 'Home, first opened').toHaveLength(1)
  const seen: string[] = []
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, `19-home-first-opened-${who}-${w}`)
  for (const h of ['reports/assist', 'sales/invoices', 'sales/delivery-notes', 'finance/bills', 'finance/receipts', 'procurement/orders', 'inventory/items', 'masters/customers', 'settings/audit', 'hr/employees', 'reports/home']) {
    await page.evaluate(x => { location.hash = `#/${x}` }, h)
    await page.waitForTimeout(700)
    seen.push(h); expect(await count(), h).toHaveLength(1)
    if (h === 'sales/delivery-notes' || h === 'settings/audit' || h === 'sales/invoices' || h === 'reports/home') await shot(page, `20-one-${who}-${w}-${h.replace('/', '-')}`)
    // full screen folds the row beside Help away: the list keeps its Refresh on its own toolbar
    const full = page.getByTestId('full-view')
    if (h !== 'reports/home' && w > 500 && await full.first().isVisible()) {
      await full.first().click(); await page.waitForTimeout(300)
      expect(await count(), `${h}, full screen`).toHaveLength(1)
      await page.locator('button.refresh-round:visible').click(); await expect(page.locator('button.refresh-round:visible')).toHaveClass(/done/, { timeout: 15_000 })
      if (h === 'sales/invoices') await shot(page, `21-full-screen-${who}`)
      await page.getByTestId('full-view-exit').click()
    }
  }
  await sameLoad(page)
})

test.describe('9. opened from a saved draft', () => {
  test('a sales invoice draft being edited, then the posted invoice being amended', async ({ page, browser }) => {
    const other = await asOwner(browser)
    await signIn(page, 'layla'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts'))
    await halfInvoice(page)
    await page.getByTestId('inv-save').click()
    await expect(page.getByTestId('pdraft-view')).toBeVisible()
    // Refresh on the draft itself: still there, with its own next steps
    await press(page); await expect(page.getByTestId('pdraft-edit')).toBeVisible(); await expect(page.getByTestId('pdraft-submit')).toBeVisible()
    await page.getByTestId('pdraft-edit').click()
    await expect(page.getByTestId('qty-LED-12')).toHaveValue('7')
    await page.getByTestId('qty-LED-12').fill('6'); await page.getByTestId('amt-LED-12').fill('21.5'); await page.waitForTimeout(500)
    const a = await typed(page), n = uniq()
    await other.add('/customers', { name: `Draft Customer ${n}`, phone: '+971 4 555 0101', city: 'Dubai' })
    await press(page); await page.waitForTimeout(500)
    expect(await typed(page)).toEqual(a)
    await expect(option(page, 'so-customer', `Draft Customer ${n}`)).toHaveCount(1)
    await shot(page, '30-invoice-draft-edited-kept')
    await page.getByTestId('inv-save').click()
    await expect(page.getByTestId('pdraft-submit')).toBeVisible()
    await page.getByTestId('pdraft-submit').click()
    await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
    await expect(page.locator('.drawer').last().getByTestId('posted-amend')).toBeVisible({ timeout: 15_000 })
    await press(page)
    await page.getByTestId('posted-amend').click()
    await page.getByTestId('posted-amend-reason').fill('The price agreed was lower'); await page.getByTestId('posted-amend-go').click()
    await expect(page.getByTestId('qty-LED-12')).toHaveValue('6')
    await page.getByTestId('qty-LED-12').fill('5'); await page.waitForTimeout(500)
    const b = await typed(page)
    await press(page); await page.waitForTimeout(500)
    expect(await typed(page)).toEqual(b)
    await sameLoad(page); await shot(page, '31-posted-invoice-amend-kept')
    await other.close()
  })

  test('a bill draft made from a purchase order keeps its part quantity, also after it is changed again', async ({ page, browser }) => {
    const other = await asOwner(browser)
    const po = await other.add('/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'CBL-25', qty: '12', unitPrice: '4' }] })
    await other.add(`/purchase-orders/${po.id}/confirm`, {}); await other.add(`/purchase-orders/${po.id}/receive`, {})
    await signIn(page, 'arjun'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts'))
    await go(page, 'procurement/orders')
    await page.getByRole('row', { name: new RegExp(po.docNo) }).locator('td').first().click()
    await page.getByTestId('po-bill').click()
    const qty = page.getByTestId('bill-po-lines').locator('input[type=number]').first()
    await qty.fill('5'); await page.getByTestId('bill-ref').or(page.getByPlaceholder('e.g. INV-20931')).first().fill(`RF-${uniq()}`)
    await page.getByTestId('bill-save').click()
    await page.getByTestId('pdraft-edit').click()
    await expect(qty).toHaveValue('5')
    await press(page); await page.waitForTimeout(500); await expect(qty).toHaveValue('5')
    await qty.fill('6'); await page.waitForTimeout(300)
    const a = await typed(page)
    await press(page); await page.waitForTimeout(500)
    expect(await typed(page)).toEqual(a); await expect(qty).toHaveValue('6')
    await sameLoad(page); await shot(page, '32-bill-draft-kept')
    await other.close()
  })
})
