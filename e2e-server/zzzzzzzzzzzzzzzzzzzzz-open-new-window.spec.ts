import { test, expect, type Page, type BrowserContext, type Browser } from '@playwright/test'

/*
 * 16 Dec: the button now opens the record in a new browser TAB (the user's request: "open in new tab is fine"), not a
 * separate window sized like this one. Every other behaviour below is unchanged; test names keep "window" where the
 * check is about the record opening separately, and openNew also checks that it is a tab, not a popup window.
 *
 * Open in new window (15 Dec request): a saved record's side panel has an Open in new window button in its header, so a
 * user can keep several records open at the same time. The new window opens signed in, on the same screen, with that
 * record on top; the window it came from stays as it was. Forms and "+ New" popups have none, so no typing is lost.
 * A link opened by a role or branch that may not see the record says it is not available. Screenshots go to SHOTS.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.SHOTS
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }) }
async function signIn(page: Page, who: string, goto = true) {
  if (goto) await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
type Doc = { id: string; docNo: string }
const top = (page: Page) => page.locator('.drawer').last()
const nw = (page: Page) => top(page).getByTestId('drawer-new-window')
const openRow = async (page: Page, route: string, text: string) => {
  await page.goto(route)
  await page.getByRole('row', { name: new RegExp(text) }).first().locator('td').first().click()
  await expect(top(page)).toContainText(text)
}
/** A separate window is what window.open makes when it is given a size (width=, height=); a link or window.open without a
 *  size opens a tab. Count the sized ones this page asks for, so a test can show the button never asks for one. */
const watchSizedWindows = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __sizedWindows?: number; __openWatched?: boolean }
  w.__sizedWindows = 0
  if (w.__openWatched) return
  w.__openWatched = true
  const orig = window.open.bind(window)
  window.open = (url?: string | URL, target?: string, features?: string) => { if (/\b(width|height)=/.test(features ?? '')) w.__sizedWindows!++; return orig(url, target, features) }
})
const expectNoSizedWindow = async (page: Page) => expect(await page.evaluate(() => (window as unknown as { __sizedWindows?: number }).__sizedWindows)).toBe(0)
/** a plain click on the button: a new tab opens on the same record (16 Dec: a tab, not a separate sized popup window) */
const openNew = async (context: BrowserContext, page: Page) => {
  await watchSizedWindows(page)
  const [win] = await Promise.all([context.waitForEvent('page'), nw(page).click()])
  await win.waitForLoadState()
  await expect(win.getByTestId('user-menu')).toBeVisible({ timeout: 20000 })
  await expectNoSizedWindow(page)
  return win
}
const freshAs = async (browser: Browser, who: string) => {
  const c = await browser.newContext({ baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', viewport: { width: 1440, height: 900 } })
  const p = await c.newPage(); p.on('pageerror', e => { throw e })
  await signIn(p, who); return p
}
const linkOf = async (page: Page) => (await nw(page).getAttribute('href'))!.replace(/^https?:\/\/[^/]+/, '')

let inv: Doc, po: Doc, bill: Doc, invLink = ''

test.describe.configure({ mode: 'serial' })
test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('owner: the invoice panel opens in a new window on the same record; this window stays as it was', async ({ page, context }) => {
  await signIn(page, 'layla')
  const q = await apiPost<Doc>(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 2 }] })
  const so = await apiPost<Doc>(page, `/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' })
  await apiPost(page, `/sales-orders/${so.id}/confirm`, {})
  await apiPost(page, `/sales-orders/${so.id}/deliver`, {})
  inv = await apiPost<Doc>(page, `/sales-orders/${so.id}/invoice`, {})
  await page.goto('/#/sales/invoices')
  await page.locator('main input').first().fill(inv.docNo)
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().locator('td').first().click()
  await expect(top(page)).toContainText(inv.docNo)
  await expect(nw(page)).toBeVisible()
  await expect(nw(page)).toHaveAttribute('aria-label', 'Open in new tab')
  await expect(nw(page)).toHaveAttribute('title', 'Open this record in a new tab.')
  await expect(nw(page)).toHaveAttribute('target', '_blank')
  invLink = await linkOf(page)
  expect(invLink).toContain('#/sales/invoices')
  await nw(page).hover()
  await shot(page, 'nw-01-owner-invoice-button-in-header')
  const win = await openNew(context, page)
  await expect(top(win)).toContainText(inv.docNo)
  // a new tab with no link back to this one (noopener)
  expect(await win.evaluate(() => window.opener)).toBeNull()
  // the address no longer asks for the panel, so a reload or Back does not open it again; the company is kept
  expect(win.url()).not.toContain('panel=')
  expect(win.url()).toContain('#/sales/invoices')
  await expect(win.locator('main h1')).toHaveText('Invoices')
  await shot(win, 'nw-02-owner-invoice-in-new-window')
  // this window: the same invoice still open, with the list underneath and its filter kept
  await expect(top(page)).toContainText(inv.docNo)
  await expect(page.locator('main input').first()).toHaveValue(inv.docNo)
  // Back in the new window returns to the list there; this window is not touched
  await top(win).getByTestId('drawer-back').click()
  await expect(win.locator('.drawer')).toHaveCount(0)
  await expect(top(page)).toContainText(inv.docNo)
  await win.reload(); await expect(win.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await expect(win.locator('.drawer')).toHaveCount(0)
  await win.close()
})

test('owner: an invoice, a purchase order and an item open side by side in three windows at the same time', async ({ page, context }) => {
  await signIn(page, 'layla')
  po = await apiPost<Doc>(page, '/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5, unitPrice: 20 }] })
  await apiPost(page, `/purchase-orders/${po.id}/confirm`, {})
  await openRow(page, '/#/sales/invoices', inv.docNo)
  const w1 = await openNew(context, page)
  await openRow(page, '/#/procurement/orders', po.docNo)
  const w2 = await openNew(context, page)
  await page.goto('/#/inventory/items')
  await page.locator('main input').first().fill('LED-12')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().click()
  await expect(top(page)).toContainText('LED-12')
  const w3 = await openNew(context, page)
  await expect(top(w1)).toContainText(inv.docNo)
  await expect(top(w2)).toContainText(po.docNo)
  await expect(top(w3)).toContainText('LED-12')
  await expect(w2.locator('main h1')).toHaveText('Purchase Orders')
  await expect(w3.locator('main h1')).toHaveText('Items')
  await shot(w1, 'nw-03a-window-1-invoice'); await shot(w2, 'nw-03b-window-2-purchase-order'); await shot(w3, 'nw-03c-window-3-item')
  // closing a panel in one window leaves the others open
  await w2.keyboard.press('Escape')
  await expect(w2.locator('.drawer')).toHaveCount(0)
  await expect(top(w1)).toContainText(inv.docNo); await expect(top(w3)).toContainText('LED-12')
  for (const w of [w1, w2, w3]) await w.close()
})

test('owner: new forms and "+ New" popups have no Open in new window, so typing is never lost', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(top(page).locator('h2')).toHaveText('New sales invoice')
  await expect(page.getByTestId('drawer-new-window')).toHaveCount(0)
  await page.getByTestId('so-wh').selectOption('__new__')
  await expect(page.locator('.drawer.drawer-quick').last().locator('h2')).toHaveText('New warehouse')
  await expect(page.getByTestId('drawer-new-window')).toHaveCount(0)
  await shot(page, 'nw-04-owner-new-popup-no-button')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await expect(top(page).locator('h2')).toHaveText('New purchase order')
  await expect(page.getByTestId('drawer-new-window')).toHaveCount(0)
  await shot(page, 'nw-05-owner-new-po-form-no-button')
})

test('owner: Ctrl+click also opens a new tab', async ({ page, context }) => {
  await signIn(page, 'layla')
  await openRow(page, '/#/procurement/orders', po.docNo)
  const [tab] = await Promise.all([context.waitForEvent('page'), nw(page).click({ modifiers: ['ControlOrMeta'] })])
  await tab.waitForLoadState()
  await expect(top(tab)).toContainText(po.docNo, { timeout: 20000 })
  await tab.close()
})

test('a link opened while signed out asks for sign-in, then opens the record', async ({ browser }) => {
  const c = await browser.newContext({ baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', viewport: { width: 1440, height: 900 } })
  const p = await c.newPage()
  await p.goto(invLink)
  await expect(p.getByTestId('login-email')).toBeVisible()
  await shot(p, 'nw-06a-link-signed-out-asks-sign-in')
  await signIn(p, 'layla', false)
  await expect(top(p)).toContainText(inv.docNo, { timeout: 20000 })
  await expect(p.locator('main h1')).toHaveText('Invoices')
  await shot(p, 'nw-06b-link-after-sign-in-opens-record')
  await c.close()
})

test('warehouse (Sharjah): a Dubai invoice link says it is not available; its own Sharjah order opens in a new window', async ({ browser }) => {
  const p = await freshAs(browser, 'yousuf')
  // the app takes the record out of the address once it opens it, so no reload here: a reload would open nothing
  await p.goto(invLink)
  await expect(top(p).locator('h2')).toHaveText('Record not available')
  await expect(top(p).getByTestId('panel-not-available')).toContainText('not available to you')
  await expect(p.getByTestId('drawer-new-window')).toHaveCount(0)
  await expect(top(p)).not.toContainText(inv.docNo)
  await shot(p, 'nw-07-warehouse-dubai-invoice-not-available')
  await openRow(p, '/#/procurement/orders', po.docNo)
  await expect(nw(p)).toBeVisible()
  const win = await openNew(p.context(), p)
  await expect(top(win)).toContainText(po.docNo)
  await shot(win, 'nw-08-warehouse-own-po-in-new-window')
  await p.context().close()
})

test('HR: an invoice link opens nothing of it; the employee preview offers no new window', async ({ browser }) => {
  const p = await freshAs(browser, 'mariam')
  // the app takes the record out of the address once it opens it, so no reload here: a reload would open nothing
  await p.goto(invLink)
  await expect(top(p).locator('h2')).toHaveText('Record not available')
  await expect(p.getByTestId('drawer-new-window')).toHaveCount(0)
  await shot(p, 'nw-09-hr-invoice-link-not-available')
  await p.keyboard.press('Escape')
  // HR keeps people on its own screens on the server: the employee preview's details panel offers no New window there
  await p.goto('/#/hr/employees')
  await p.locator('[data-rec^="employee:"]', { hasText: 'Yousuf Rahman' }).first().hover()
  await p.getByTestId('record-preview').getByTestId('rp-view-details').click()
  await expect(p.getByTestId('record-details')).toContainText('Yousuf Rahman')
  await expect(p.getByTestId('record-details').getByTestId('open-new-window')).toHaveCount(0)
  await shot(p, 'nw-10-hr-employee-preview-no-new-window')
  await p.context().close()
})

test('sales: its own Dubai invoice opens in a new window', async ({ browser }) => {
  const p = await freshAs(browser, 'aisha')
  await p.goto('/#/sales/invoices')
  await p.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await p.getByRole('row', { name: new RegExp(inv.docNo) }).first().locator('td').first().click()
  await expect(top(p)).toContainText(inv.docNo)
  const win = await openNew(p.context(), p)
  await expect(top(win)).toContainText(inv.docNo)
  await shot(win, 'nw-11-sales-invoice-in-new-window')
  await p.context().close()
})

test('finance: a bill opens in a new window', async ({ browser }) => {
  const p = await freshAs(browser, 'arjun')
  // the Owner receives the goods on the PO first, so the bill has something to bill
  const o = await freshAs(browser, 'layla'); await apiPost(o, `/purchase-orders/${po.id}/receive`, {}); await o.context().close()
  bill = await apiPost<Doc>(p, '/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `NW-${Date.now() % 100000}`, poId: po.id, lines: [{ poLineNo: 1, qty: 5 }] })
  await openRow(p, '/#/finance/bills', bill.docNo)
  const win = await openNew(p.context(), p)
  await expect(top(win)).toContainText(bill.docNo)
  await expect(win.locator('main h1')).toHaveText('Purchase Bills')
  await shot(win, 'nw-12-finance-bill-in-new-window')
  await p.context().close()
})

test('the preview details panel offers New window beside Open full record', async ({ page, context }) => {
  await signIn(page, 'layla')
  // a customer's card (an item's View details opens the item in a new tab itself since 18 Dec)
  await page.goto('/#/crm/customers')
  await page.locator('main button.link').first().hover()
  const who = (await page.getByTestId('record-preview').getByTestId('rp-name').textContent())!.trim()
  await page.getByTestId('record-preview').getByTestId('rp-view-details').click()
  const panel = page.getByTestId('record-details')
  await expect(panel.getByTestId('rp-open-full')).toBeVisible()
  await expect(panel.getByTestId('open-new-window')).toBeVisible()
  await expect(panel.getByTestId('open-new-window')).toHaveText('New tab')
  await shot(page, 'nw-13-preview-panel-new-window')
  await watchSizedWindows(page)
  const [win] = await Promise.all([context.waitForEvent('page'), panel.getByTestId('open-new-window').click()])
  await expect(top(win)).toContainText(who, { timeout: 20000 })
  await expectNoSizedWindow(page)
  // the preview panel here is untouched
  await expect(panel).toBeVisible()
  await win.close()
})

test('Arabic and phone: the button is translated; a phone leaves it out so its header stays as before', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openRow(page, '/#/sales/invoices', inv.docNo)
  await expect(nw(page)).toHaveAttribute('aria-label', 'فتح في علامة تبويب جديدة')
  await shot(page, 'nw-14-arabic')
  await page.keyboard.press('Escape')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).not.toHaveAttribute('dir', 'rtl')
  await openRow(page, '/#/sales/invoices', inv.docNo)
  // a phone shows one screen at a time and its panel header has no room to spare: the button is left out there
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(nw(page)).toBeHidden()
  await expect(top(page).getByTestId('drawer-back')).toBeVisible()
  await expect(top(page).getByTestId('doc-next')).toBeVisible()
  await shot(page, 'nw-15-phone-390')
})

test('a tampered or form address opens nothing and the screen works', async ({ page }) => {
  await signIn(page, 'layla')
  for (const bad of ['not-json', JSON.stringify({ kind: 'invoice-new' }), JSON.stringify({ kind: 'po', id: 5 })]) {
    await page.goto(`/?panel=${encodeURIComponent(bad)}#/sales/invoices`); await page.reload()
    await expect(page.locator('main h1')).toHaveText('Invoices')
    await expect(page.locator('.drawer')).toHaveCount(0)
    expect(page.url()).not.toContain('panel=')
  }
})
