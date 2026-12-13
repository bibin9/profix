import { test, expect, type Page, type Route } from '@playwright/test'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
/* Stream J draft protection (BR-35, BR-50, BR-69) with the 50,000-item catalogue: unsaved edits when leaving, a network that
   drops during a save, and a double click on Save or Issue. Counts come straight from the database, so "posted once" is
   what PostgreSQL holds, not what the screen says. */
const PW = 'Profix-e2e-2026'
const LABEL = process.env.LABEL || 'drafts'
const DB = process.env.PERF_DB || 'postgres://profix:profix@localhost:5432/profix_perf'
const SHOTS = `/home/user/perf/shots/${LABEL}`
fs.mkdirSync(SHOTS, { recursive: true })
const rec = (name: string, extra: object = {}) => { const line = JSON.stringify({ label: LABEL, name, ...extra }); console.log(line); fs.appendFileSync(`/home/user/perf/results-${LABEL}.jsonl`, line + '\n') }
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` })
const sql = (q: string) => execSync(`psql "${DB}" -Atc "${q}"`).toString().trim()
const invoices = () => Number(sql('select count(*) from sales_invoice'))
const orders = () => Number(sql('select count(*) from purchase_order'))
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 300_000 })
  await page.waitForFunction(() => !document.body.innerText.includes('Loading your books'), null, { timeout: 300_000 })
}
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}
const stockSkus: string[] = []; for (let g = 1; stockSkus.length < 1200; g++) if (g % 50 && g % 37) stockSkus.push('SYN-' + String(g).padStart(5, '0'))
const drawer = (page: Page) => page.locator('.drawer').last()
const lines = (page: Page) => drawer(page).locator('.line-table tbody tr')
let from = 0
/** A new invoice with `n` lines pasted from a spreadsheet, as a counter clerk would. */
const newInvoice = async (page: Page, n: number) => {
  await page.evaluate(() => { location.hash = '#/sales/invoices' })
  await page.getByTestId('inv-new').click()
  await choose(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
  await choose(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  await page.getByTestId('line-find-items').click()
  const ip = page.getByTestId('item-picker')
  await ip.getByTestId('ip-mode-paste').click()
  await ip.getByTestId('ip-paste-text').fill(stockSkus.slice(from, from + n).map(s => `${s}\t1`).join('\n'))
  from += n
  await ip.getByTestId('ip-paste-check').click()
  await expect(ip.getByTestId('ip-paste-take')).toContainText(`(${n})`, { timeout: 60_000 })
  await ip.getByTestId('ip-paste-take').click()
  await ip.getByTestId('ip-add-selected').click()
  await expect(lines(page)).toHaveCount(n, { timeout: 60_000 })
}
const savedToast = (page: Page) => page.locator('.toast').filter({ hasText: /Sales invoice INV-\d{4}-\d{5} raised/ })
const isInvoicePost = (r: Route) => r.request().method() === 'POST' && new URL(r.request().url()).pathname === '/api/sales-invoices'

test.describe.configure({ mode: 'serial' })

test('unsaved 100-line invoice: browser Back, address bar, reload, then Discard', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 100)
  await shot(page, '01-unsaved-invoice-100-lines')
  const hashBefore = await page.evaluate(() => location.hash)
  await page.goBack()
  await page.waitForTimeout(800)
  const askBack = await page.getByTestId('discard-keep').count()
  rec('browser Back with an unsaved 100-line invoice', { linesBefore: 100, linesAfter: await lines(page).count(), hashBefore, hashAfter: await page.evaluate(() => location.hash), ask: askBack })
  await shot(page, '02-after-browser-back')
  if (askBack) await page.getByTestId('discard-keep').click()
  // the address bar (or a link elsewhere) to another screen
  await page.evaluate(() => { location.hash = '#/inventory/items' })
  await page.waitForTimeout(800)
  const askAddr = await page.getByTestId('discard-keep').count()
  rec('address bar to another screen with an unsaved invoice', { linesAfter: await lines(page).count(), hashAfter: await page.evaluate(() => location.hash), ask: askAddr })
  await shot(page, '03-after-address-bar')
  if (askAddr) await page.getByTestId('discard-keep').click()
  // reload (F5) or closing the tab: the browser's own "Leave site?" question
  const asked: string[] = []
  const onDialog = (d: import('@playwright/test').Dialog) => { asked.push(d.type()); void d.dismiss() } // dismiss = stay on the page
  page.on('dialog', onDialog)
  await page.reload({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(800)
  page.off('dialog', onDialog)
  const afterReload = await lines(page).count()
  rec('reload with an unsaved 100-line invoice, user answers Stay', { dialogs: asked, linesAfter: afterReload })
  await shot(page, '04-after-reload-stay')
  // still able to leave on purpose: Discard closes the invoice and nothing is saved
  const n0 = invoices()
  if (afterReload) {
    await page.keyboard.press('Escape')
    await page.getByTestId('discard-yes').click()
    await expect(page.locator('.drawer')).toHaveCount(0)
    await page.goBack()
    await page.waitForTimeout(500)
    rec('Discard, then Back works as before', { drawers: await page.locator('.drawer').count(), hash: await page.evaluate(() => location.hash), invoicesAdded: invoices() - n0 })
    await shot(page, '05-discarded-then-back')
  }
  expect(askBack).toBe(1); expect(askAddr).toBe(1); expect(asked).toEqual(['beforeunload']); expect(afterReload).toBe(100)
})

test('a saved invoice: Back and reload are not stopped', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 5)
  await page.getByTestId('inv-save').click()
  await expect(savedToast(page)).toBeVisible({ timeout: 60_000 })
  const asked: string[] = []
  page.on('dialog', d => { asked.push(d.type()); void d.accept() })
  await page.evaluate(() => { location.hash = '#/inventory/items' })
  await page.waitForTimeout(500)
  const ask = await page.getByTestId('discard-keep').count()
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 120_000 })
  rec('after saving, leaving is not stopped', { ask, dialogs: asked, hash: await page.evaluate(() => location.hash) })
  await shot(page, '06-saved-leaves-freely')
  expect(ask).toBe(0); expect(asked).toEqual([])
})

test('network drops before the save reaches the server: one invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 100)
  const n0 = invoices()
  let dropped = 0
  await page.route('**/api/sales-invoices', async r => { if (isInvoicePost(r) && dropped === 0) { dropped++; return r.abort('internetdisconnected') } return r.fallback() })
  await page.getByTestId('inv-save').click()
  await expect(savedToast(page)).toBeVisible({ timeout: 60_000 })
  rec('network drop before the server, then the automatic retry', { dropped, invoicesAdded: invoices() - n0 })
  expect(invoices() - n0).toBe(1)
  await shot(page, '07-drop-before-server-saved-once')
})

test('answer lost after the server saved: one invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 100)
  const n0 = invoices()
  let lost = 0
  await page.route('**/api/sales-invoices', async r => {
    if (isInvoicePost(r) && lost === 0) { lost++; await r.fetch(); return r.abort('connectionreset') } // saved on the server, answer never arrives
    return r.fallback()
  })
  await page.getByTestId('inv-save').click()
  await expect(savedToast(page)).toBeVisible({ timeout: 60_000 })
  rec('answer lost after the server saved, then the automatic retry', { lost, invoicesAdded: invoices() - n0 })
  expect(invoices() - n0).toBe(1)
  await shot(page, '08-answer-lost-saved-once')
})

test('connection down during the save, then Save pressed again: lines kept, one invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 100)
  const n0 = invoices()
  // both tries reach the server and save, but neither answer comes back (the worst case for a duplicate)
  let calls = 0
  const down = async (r: Route) => { if (isInvoicePost(r)) { calls++; await r.fetch(); return r.abort('connectionreset') } return r.fallback() }
  await page.route('**/api/sales-invoices', down)
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').filter({ hasText: /./ }).last()).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(1500)
  const err = await page.locator('.toast').last().textContent()
  const kept = await lines(page).count()
  await shot(page, '09-connection-down-error-lines-kept')
  await page.unroute('**/api/sales-invoices', down)
  await page.getByTestId('inv-save').click()
  await expect(savedToast(page)).toBeVisible({ timeout: 60_000 })
  rec('connection down during save, Save pressed again once it is back', { calls, error: err, linesKept: kept, invoicesAdded: invoices() - n0 })
  await shot(page, '10-saved-after-connection-back')
  expect(kept).toBe(100)
  expect(invoices() - n0).toBe(1)
})

test('double click on Save: one invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 200)
  const n0 = invoices()
  await page.getByTestId('inv-save').dblclick()
  await expect(savedToast(page)).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(2000)
  rec('double click on Save, 200-line invoice', { invoicesAdded: invoices() - n0 })
  await shot(page, '11-double-click-save-once')
  expect(invoices() - n0).toBe(1)
})

test('three fast clicks on Save while the server is slow: one invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await newInvoice(page, 100)
  const n0 = invoices()
  await page.route('**/api/sales-invoices', async r => { if (isInvoicePost(r)) await new Promise(res => setTimeout(res, 1500)); return r.fallback() })
  const b = page.getByTestId('inv-save')
  await b.click(); await b.click({ timeout: 2000 }).catch(() => {}); await b.click({ timeout: 2000 }).catch(() => {})
  await expect(savedToast(page)).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(3000)
  rec('three clicks on Save while the server takes 1.5 s', { invoicesAdded: invoices() - n0 })
  await shot(page, '12-triple-click-slow-server-once')
  expect(invoices() - n0).toBe(1)
})

/** Ten stock items not on any purchase order yet, so no "already on order" question comes first. */
const freshSkus = () => sql("select sku from item where sku like 'SYN-%' and kind='stock' and sku not in (select sku from purchase_order_line) order by sku desc limit 10").split('\n')
const newPO = async (page: Page, skus: string[]) => {
  await page.evaluate(() => { location.hash = '#/procurement/orders' })
  await page.getByRole('button', { name: /New purchase order/ }).first().click({ timeout: 15_000 })
  const dr = drawer(page)
  await dr.getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr.getByRole('combobox').nth(1).selectOption('WH-DXB-MAIN')
  for (const s of skus) { await page.getByPlaceholder(/Scan or type/).fill(s); await page.getByPlaceholder(/Scan or type/).press('Enter') }
  await expect(lines(page)).toHaveCount(skus.length)
}
const poIssued = (page: Page) => page.locator('.toast').filter({ hasText: /Purchase order PO-\S+ issued/ })

test('double click on Issue purchase order: one order', async ({ page }) => {
  await signIn(page, 'layla')
  const skus = freshSkus()
  await newPO(page, skus)
  const n0 = orders()
  await page.getByTestId('po-issue').dblclick()
  await expect(poIssued(page)).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(2000)
  rec('double click on Issue purchase order', { ordersAdded: orders() - n0 })
  await shot(page, '13-double-click-issue-po-once')
  expect(orders() - n0).toBe(1)
  // the same items again: the screen asks first ("already on order"); a double click on Issue anyway posts one order
  await page.keyboard.press('Escape') // the issued order opens; close it
  await expect(page.locator('.drawer')).toHaveCount(0)
  await newPO(page, skus)
  const n1 = orders()
  await page.getByTestId('po-issue').click()
  await expect(page.getByTestId('buy-confirm-issue')).toBeVisible()
  await shot(page, '14-po-already-on-order-question')
  await page.getByTestId('buy-confirm-issue').dblclick()
  await expect(poIssued(page)).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(2000)
  rec('double click on Issue anyway (already on order)', { ordersAdded: orders() - n1 })
  await shot(page, '15-double-click-issue-anyway-once')
  expect(orders() - n1).toBe(1)
})
