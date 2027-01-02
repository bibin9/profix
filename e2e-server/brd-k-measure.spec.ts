import { test, expect, type Page, type Locator } from '@playwright/test'
import { writeFileSync, mkdirSync, appendFileSync } from 'node:fs'
import { switchToFourMenus } from './menu-view'

/* BRD v1.2 BR-47 (minimum-effort task design): measured user journeys, by role.
 *
 * Each journey runs one business task from its first step to its last and counts what the user does: clicks (a pick in a
 * list is two: open it, choose), keys typed, menu visits (each time the top menu is opened), scrolling (pixels, measured in
 * the page), error messages shown, and wall time. It runs twice where a linked next stage can be reached two ways:
 *   menu      the user goes back to the menu for every stage (how the task was done before the next-step buttons), and
 *   in place  the user takes each next step from the document they are on (the button that shows only when it is the
 *             valid next step), never returning to the menu.
 * The difference is the avoidable effort. Compulsory menu returns = menu visits after the first stage on the in-place run:
 * the acceptance target is zero. A keyboard-only journey checks an invoice can be raised and posted without the mouse.
 * Results: BRD_K_OUT/measure.jsonl (one line per run) and a screenshot at the end of every stage. */
const PW = 'Profix-e2e-2026'
const OUT = process.env.BRD_K_OUT ?? 'test-results/brd-k'
const BUILD = process.env.BRD_K_BUILD ?? 'this build'
mkdirSync(`${OUT}/measure`, { recursive: true })

type Count = { clicks: number; keys: number; menus: number; stageMenus: number[]; errors: number; stages: string[] }
class Meter {
  c: Count = { clicks: 0, keys: 0, menus: 0, stageMenus: [], errors: 0, stages: [] }
  t0 = Date.now()
  constructor(public page: Page, public journey: string, public route: string, public role: string) {}
  async start() {
    await this.page.evaluate(() => {
      const w = window as unknown as { __scroll: number; __seen: WeakMap<object, number> }
      w.__scroll = 0; w.__seen = new WeakMap()
      if ((window as any).__scrollHooked) return
      ;(window as any).__scrollHooked = true
      addEventListener('scroll', e => {
        const el = (e.target === document ? document.scrollingElement : e.target) as HTMLElement
        const last = w.__seen.get(el) ?? 0
        w.__scroll += Math.abs(el.scrollTop - last); w.__seen.set(el, el.scrollTop)
      }, true)
    })
    this.t0 = Date.now()
  }
  async click(l: Locator) { await l.click(); this.c.clicks++ }
  async pick(l: Locator, v: string | { label: string }) { await l.selectOption(v); this.c.clicks += 2 }
  async type(l: Locator, text: string) { await l.click(); this.c.clicks++; await l.fill(''); await l.pressSequentially(text); this.c.keys += text.length }
  async key(k: string) { await this.page.keyboard.press(k); this.c.keys++ }
  /** Tab (counted) until the control has the focus; fails if it is not reachable by Tab within 25 stops. */
  async tabTo(l: Locator) {
    for (let i = 0; i < 25; i++) {
      if (await l.evaluate(el => el === document.activeElement || el.contains(document.activeElement)).catch(() => false)) return
      await this.key('Tab')
    }
    throw new Error('not reachable by Tab')
  }
  async typeKeys(text: string) { await this.page.keyboard.type(text); this.c.keys += text.length }
  /** Through the top menu: open it, pick the area, pick the screen or a Start new entry. */
  async menu(section: string, area: string | null, entry: string) {
    await this.click(this.page.getByTestId(`topnav-${section}`)); this.c.menus++
    if (!area) {
      // Start new shows while no area is open; the menu reopens on the area used last, which the user folds first
      const open = this.page.locator('[data-testid^="tnav-"][aria-expanded="true"]')
      if (await open.count()) await this.click(open.first())
      await this.click(this.page.locator('.tn-menu').getByRole('button', { name: new RegExp(`^\\s*${entry}\\s*$`) }).first()); return
    }
    // the menu remembers the area opened last time: a click on an open area would fold it again
    const a = this.page.getByTestId(`tnav-${area.toLowerCase()}`)
    if ((await a.getAttribute('aria-expanded')) !== 'true') await this.click(a)
    // an entry reads its name then a one-line description ("Purchase OrderOrder goods, with...")
    await this.click(this.page.locator('.tn-menu').getByRole('button', { name: new RegExp(`^\\s*${entry}(?![a-z ])`) }).first())
  }
  /** A stage is done: note it, how many menu visits it took, and take its picture. */
  async stage(name: string) {
    this.c.errors += await this.page.locator('.toast-err').count()
    this.c.stageMenus.push(this.c.menus - this.c.stageMenus.reduce((a, b) => a + b, 0))
    this.c.stages.push(name)
    await this.page.screenshot({ path: `${OUT}/measure/${this.journey}-${this.route.replace(' ', '-')}-${this.c.stages.length}-${name.replace(/\W+/g, '-')}.png` })
  }
  async done() {
    const scroll = Math.round(await this.page.evaluate(() => (window as unknown as { __scroll: number }).__scroll))
    const compulsory = this.c.stageMenus.slice(1).reduce((a, b) => a + b, 0)
    // a typical person's time by the keystroke-level model (Card, Moran and Newell): point and click 1.1 s, key 0.28 s,
    // a menu visit adds 1.35 s to find the way; an estimate of effort, not a stopwatch reading
    const klm = +(this.c.clicks * 1.1 + this.c.keys * 0.28 + this.c.menus * 1.35).toFixed(1)
    const row = { build: BUILD, journey: this.journey, route: this.route, role: this.role, ...this.c, scroll, compulsoryMenuReturns: compulsory, estSeconds: klm, scriptMs: Date.now() - this.t0 }
    appendFileSync(`${OUT}/measure.jsonl`, JSON.stringify(row) + '\n')
    return row
  }
}

const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // the journeys go through the four-menu Transactions areas; every-module menus are the default since 13 Dec, so switch first
  await switchToFourMenus(page)
}
const toast = (page: Page) => page.locator('.toast').last()
const closeAll = async (m: Meter) => { for (let k = 0; k < 5 && await m.page.locator('.drawer').count(); k++) await m.key('Escape') }
const api = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>

// ---- Purchase to pay (Owner of a small company, or a branch manager): order, receive, bill, pay ------------------------
async function buy(page: Page, route: 'menu' | 'in place', ref: string) {
  const m = new Meter(page, 'purchase-to-pay', route, 'Owner'); await m.start()
  await m.menu('transactions', null, 'New purchase order')
  const dr = page.locator('.drawer').last()
  await m.pick(dr.getByRole('combobox').first(), { label: 'Coralline Cable Industries FZE' })
  await m.pick(dr.getByRole('combobox').nth(1), 'WH-DXB-MAIN')
  await m.click(page.getByTestId('line-add-item')); await m.typeKeys('LED-12'); await m.key('Enter')
  await m.type(dr.locator('input[type=number]').first(), '10')
  await m.click(dr.getByRole('button', { name: 'Save', exact: true }))
  const ask = page.getByTestId('buy-confirm-issue'); if (await ask.isVisible({ timeout: 2500 }).catch(() => false)) await m.click(ask)
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  const po = (await api<{ id: string; docNo: string; supplierId: string }[]>(page, '/purchase-orders'))[0]!
  await m.stage('order issued')
  if (route === 'menu') { await closeAll(m); await m.menu('transactions', 'Purchase', 'Purchase Order'); await m.click(page.getByRole('row', { name: new RegExp(po.docNo) }).first()) }
  await m.click(page.getByTestId('po-receive'))
  await m.click(page.getByTestId('review-post'))
  await expect(toast(page)).toContainText('Goods received')
  await m.stage('goods received')
  if (route === 'menu') {
    await closeAll(m); await m.menu('transactions', 'Purchase', 'Purchase Bill'); await m.click(page.getByTestId('bill-new'))
    await m.pick(page.getByTestId('bill-po-supplier'), po.supplierId); await m.pick(page.getByTestId('bill-po'), po.id)
  } else await m.click(page.getByTestId('po-bill'))
  await m.type(page.getByTestId('bill-ref'), ref)
  await m.click(page.getByTestId('bill-save'))
  await expect(toast(page)).toContainText(/Bill .+ recorded/)
  await m.stage('bill recorded')
  const bill = (await api<{ id: string; docNo: string; supplierInvoiceNo: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === ref)!
  if (route === 'menu') {
    await closeAll(m); await m.menu('transactions', 'Finance', 'Supplier Payment')
    await m.click(page.getByRole('button', { name: 'Pay supplier' }).first())
    await m.pick(page.getByTestId('pay-supplier'), { label: 'Coralline Cable Industries FZE' })
    // the amount starts at what is open on the supplier's bills, oldest first, so the user leaves it
  } else {
    if (!(await page.getByTestId('bill-pay').isVisible().catch(() => false))) await m.click(page.getByRole('button', { name: bill.docNo }).first())
    await m.click(page.getByTestId('bill-pay'))
  }
  const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible({ timeout: 1500 }).catch(() => false)) await m.click(od)
  await m.click(page.getByTestId('pay-save'))
  await expect(toast(page)).toContainText(/Supplier payment .+ recorded/)
  await m.stage('paid')
  expect(Number((await api<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.id === bill.id)!.outstanding)).toBe(0)
  await closeAll(m)
  return m.done()
}

// ---- Order to cash (Owner): sales order, invoice with delivery, receipt -------------------------------------------------
async function sell(page: Page, route: 'menu' | 'in place') {
  const m = new Meter(page, 'order-to-cash', route, 'Owner'); await m.start()
  await m.menu('transactions', null, 'New sales order')
  await m.pick(page.getByTestId('so-customer'), { label: 'Desert Rose Interiors' })
  await m.pick(page.getByTestId('so-wh'), 'WH-DXB-MAIN')
  await m.click(page.getByTestId('line-add-item')); await m.typeKeys('LED-12'); await m.key('Enter')
  await m.click(page.getByTestId('so-save'))
  await m.click(page.getByTestId('so-submit')) // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\d{4}-\d{5} confirmed/)
  const so = (await api<{ id: string; docNo: string }[]>(page, '/sales-orders'))[0]!
  await m.stage('order confirmed')
  if (route === 'menu') { await closeAll(m); await m.menu('transactions', 'Sales', 'Sales Order'); await m.click(page.getByRole('row', { name: new RegExp(so.docNo) }).first()) }
  else if (!(await page.getByTestId('so-deliver').isVisible().catch(() => false))) await m.click(page.getByRole('button', { name: so.docNo }).first())
  // Deliver and invoice together: the delivery note and the tax invoice in one step
  await expect(page.getByTestId('so-deliver')).toBeEnabled()
  await m.click(page.getByTestId('so-deliver'))
  await m.click(page.getByTestId('review-post'))
  await expect(toast(page)).toContainText(/INV-\d{4}-\d{5}/)
  await m.stage('invoiced and delivered')
  const inv = (await api<{ id: string; docNo: string; customerName: string }[]>(page, '/sales-invoices')).find(i => i.customerName === 'Desert Rose Interiors')!
  if (route === 'menu') {
    await closeAll(m); await m.menu('transactions', 'Finance', 'Customer Receipt')
    await m.click(page.getByRole('button', { name: 'New receipt' }).first())
    await m.pick(page.getByTestId('rcpt-customer'), { label: 'Desert Rose Interiors' })
    await m.click(page.getByTestId(`rcpt-tick-${inv.docNo}`))
    await m.click(page.getByTestId('rcpt-save'))
  } else {
    if (!(await page.getByTestId('inv-receive').isVisible().catch(() => false))) await m.click(page.getByRole('button', { name: inv.docNo }).first())
    await m.click(page.getByTestId('inv-receive'))
    const save = page.getByTestId('rcpt-save').or(page.getByTestId('inv-pay-save')).first()
    await m.click(save)
  }
  await expect(toast(page)).toContainText(/recorded|received/i)
  await m.stage('paid')
  await closeAll(m)
  return m.done()
}

// ---- Quotation to order (Sales): quote a customer, they accept, the order is confirmed ----------------------------------
async function quoteToOrder(page: Page, route: 'menu' | 'in place') {
  const m = new Meter(page, 'quotation-to-order', route, 'Sales'); await m.start()
  await m.menu('transactions', 'Sales', 'Quotation')
  await m.click(page.getByTestId('quote-new'))
  await m.pick(page.getByTestId('qn-customer'), { label: 'Blue Dhow Hospitality Group' })
  await m.click(page.getByTestId('line-add-item')); await m.typeKeys('LED-12'); await m.key('Enter')
  await m.type(page.getByTestId('qty-LED-12'), '5')
  await m.click(page.getByTestId('qn-save'))
  await m.click(page.getByTestId('quote-submit')) // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Quotation QT-\S+ submitted/)
  const qt = (await page.locator('.drawer').last().locator('h2').innerText()).split(/\s/)[0]!
  await m.stage('quotation issued')
  if (route === 'menu') {
    // the customer said yes on the phone: the order is raised from the Sales Order screen, copying the quotation
    await closeAll(m); await m.menu('transactions', 'Sales', 'Sales Order')
    await m.click(page.getByRole('button', { name: /New sales order/ }).first())
    await m.pick(page.getByTestId('so-customer'), { label: 'Blue Dhow Hospitality Group' }) // 28 Dec: their quotations show once they are chosen
    const pickQ = page.getByTestId('so-copy-quote-pick')
    await expect(pickQ).toBeVisible()
    const label = (await pickQ.locator('option').allTextContents()).find(o => o.startsWith(qt))!
    await m.pick(pickQ, { label })
  } else { await m.click(page.getByTestId('quote-accept')); await m.click(page.getByTestId('qa-continue')) } // 21 Dec: which lines were accepted (all, by default)
  await m.click(page.getByTestId('so-save'))
  await m.click(page.getByTestId('so-submit')) // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\S+ confirmed/)
  await m.stage('order confirmed')
  await closeAll(m)
  return m.done()
}

// ---- Converted lead to its first quotation (Sales) ---------------------------------------------------------------------
async function leadToQuote(page: Page, route: 'menu' | 'in place') {
  const ref = `${route === 'menu' ? 'M' : 'P'}${Date.now() % 100000}`
  const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<{ id: string }> }
  const lead = await post('/leads', { name: `Huda Saleh ${ref}`, company: `Measure Lighting ${ref} LLC`, phone: `+971 50 ${String(Date.now()).slice(-7)}`, source: 'Website', city: 'Dubai' })
  await post(`/leads/${lead.id}/convert`, {})
  // the salesperson has the converted lead open: that is where the task starts
  await page.goto('/#/crm/leads'); await page.getByText(`Huda Saleh ${ref}`).first().click()
  const m = new Meter(page, 'lead-to-quotation', route, 'Sales'); await m.start()
  await m.stage('lead converted, open')
  const company = `Measure Lighting ${ref} LLC`
  const inPlace = page.getByTestId('lead-quote')
  if (route === 'in place' && await inPlace.isVisible().catch(() => false)) await m.click(inPlace)
  else {
    // no next-step button on the lead (or the menu route): back to the menu for a new quotation
    await closeAll(m); await m.menu('transactions', 'Sales', 'Quotation'); await m.click(page.getByTestId('quote-new'))
  }
  const cust = page.getByTestId('qn-customer')
  if (!(await cust.inputValue().catch(() => ''))) await m.pick(cust, { label: company })
  await m.click(page.getByTestId('line-add-item')); await m.typeKeys('LED-12'); await m.key('Enter')
  await m.click(page.getByTestId('qn-save'))
  await m.click(page.getByTestId('quote-submit')) // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Quotation QT-\S+ submitted/)
  await m.stage('quotation issued')
  await closeAll(m)
  return m.done()
}

// ---- Keyboard only (Sales counter): a five-line invoice raised and posted without the mouse ----------------------------
async function keyboardInvoice(page: Page) {
  const m = new Meter(page, 'invoice-keyboard-only', 'keyboard', 'Owner'); await m.start()
  await m.key('F8')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  // the customer box has the focus or is the first stop; type to find, Enter to take
  const cust = page.getByTestId('so-customer')
  await m.tabTo(cust); await m.typeKeys('Desert'); await m.key('Enter')
  await expect(cust).not.toHaveValue('')
  await m.tabTo(page.getByTestId('line-add-item')) // 17 Dec: Add item takes the typed SKU
  for (const sku of ['LED-12', 'BLB-09', 'MCB-32', 'SWT-1G', 'LED-12']) { await m.typeKeys(sku); await m.key('Enter') }
  await m.key('Control+a')
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await m.stage('posted')
  await m.key('Escape')
  const row = await m.done()
  expect(row.clicks, 'no mouse').toBe(0)
  return row
}

test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 15_000 })
test('BR-47: purchase to pay, through the menu and in place', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'layla')
  const a = await buy(page, 'menu', `MEAS-M-${Date.now()}`)
  const b = await buy(page, 'in place', `MEAS-P-${Date.now()}`)
  expect(b.compulsoryMenuReturns).toBe(0)
  expect(b.clicks).toBeLessThan(a.clicks)
})
test('BR-47: order to cash, through the menu and in place', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'layla')
  const a = await sell(page, 'menu')
  const b = await sell(page, 'in place')
  expect(b.compulsoryMenuReturns).toBe(0)
  expect(b.clicks).toBeLessThan(a.clicks)
})
test('BR-47: quotation to sales order (Sales role), through the menu and in place', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'aisha')
  const a = await quoteToOrder(page, 'menu')
  const b = await quoteToOrder(page, 'in place')
  expect(b.compulsoryMenuReturns).toBe(0)
  expect(b.clicks).toBeLessThan(a.clicks)
})
test('BR-47: a converted lead to its first quotation (Sales role), through the menu and in place', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'aisha')
  const a = await leadToQuote(page, 'menu')
  const b = await leadToQuote(page, 'in place')
  // measured, not asserted: a build with no next-step button on the lead shows the menu return it still needs
  expect(b.clicks).toBeLessThanOrEqual(a.clicks)
})
test('BR-32/BR-47: a five-line invoice raised and posted by keyboard alone', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'layla')
  await keyboardInvoice(page)
})
test.afterAll(() => { writeFileSync(`${OUT}/measure-done.txt`, new Date().toISOString()) })
