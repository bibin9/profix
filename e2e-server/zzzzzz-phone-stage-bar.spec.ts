/* Client, 26 Dec ("Don't congested in phones"): the Quotation, Order, Delivery bar on top of every document was cut off at the
   right edge of a phone. Every step must be on the screen, whole, without sliding, on every document that has the bar.
   Later the same day the client hid the bar for now: this file switches it on in its own browser, so it is right when it is shown again. */
import { test, expect, type Locator, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
const drawer = (page: Page) => page.locator('.drawer').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), `${path} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const WH = 'WH-DXB-MAIN'
const go = async (page: Page, url: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    if (v.includes('all')) await b.selectOption('all')
    else { const d = await b.locator('option').evaluateAll(o => o.map(x => ({ v: (x as HTMLOptionElement).value, t: x.textContent ?? '' })).find(x => /Dubai/.test(x.t))?.v); if (d) await b.selectOption(d) }
  }
}
const openRow = async (page: Page, url: string, no: string) => {
  await go(page, url)
  const f = page.getByPlaceholder(/Filter this list|Search|Filter|تصفية|بحث/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}
const customer = (page: Page) => post(page, '/customers', { name: `Round Off Trading ${uniq()}`, phone: '+971 4 555 0190', city: 'Dubai', creditDays: 30, creditLimit: '0' })
const supplier = (page: Page) => post(page, '/suppliers', { name: `Round Off Supplies ${uniq()}`, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30 })
const order = async (page: Page, customerId: string, body: object) => { const o = await post(page, '/sales-orders', { customerId, wh: WH, date: today(), ...body }); await post(page, `/sales-orders/${o.id}/confirm`); return o }
const buy = async (page: Page, supplierId: string, body: object) => { const o = await post(page, '/purchase-orders', { supplierId, wh: WH, date: today(), expectedDate: today(), ...body }); if (o.status === 'draft') await post(page, `/purchase-orders/${o.id}/confirm`); return o }
const newest = async (page: Page, path: string) => { const r = await get(page, path); const rows = (Array.isArray(r) ? r : r.rows) as Row[]; return rows.sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0]! }

/** what is wrong with the bar: a step off the screen, text cut short, or one step's words on another's */
const cut = (page: Page) => page.getByTestId('doc-steps').last().evaluate(ol => {
  const bad: string[] = [], li = [...ol.children] as HTMLElement[]
  if (ol.scrollWidth > ol.clientWidth + 1) bad.push(`slides sideways: ${ol.scrollWidth} in ${ol.clientWidth}`)
  const words = li.flatMap(l => [...l.querySelectorAll<HTMLElement>('.ds-dot, b, small, .ds-from')].map(x => ({ l, x, r: x.getBoundingClientRect() })))
  for (const { x, r } of words) { if (r.left < 0 || r.right > innerWidth) bad.push(`off the screen: ${x.textContent}`); if (getComputedStyle(x).display !== 'inline' && x.scrollWidth > x.clientWidth + 1) bad.push(`cut: ${x.textContent}`) }
  for (const a of words) for (const b of words) if (a.l !== b.l && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) bad.push(`${a.x.textContent} on ${b.x.textContent}`)
  return bad
})
for (const [width, lang] of [[360, 'en'], [390, 'ar'], [700, 'en'], [1280, 'en']] as const) test(`every step of the document bar is whole at ${width} px (${lang})`, async ({ browser }) => {
  test.setTimeout(150_000)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage()
  await page.addInitScript(() => localStorage.setItem('profix.e2e.stepBar', '1'))
  await signIn(page, 'layla')
  const c = await customer(page), s = await supplier(page), line = [{ sku: 'LED-12', qty: '10', unitPrice: '40' }]
  const q = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines: line })
  const o = await order(page, c.id, { lines: line }), po = await buy(page, s.id, { lines: [{ ...line[0], qty: '10' }] })
  // part of the goods, so the bar says what is done and what is still to come
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
  const v = await post(page, `/sales-orders/${o.id}/invoice`, { date: today() })
  await post(page, `/purchase-orders/${po.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '4' }] })
  const g = await newest(page, `/goods-receipts?supplierId=${s.id}`)
  await post(page, '/purchase-bills', { supplierId: s.id, supplierInvoiceNo: `ST-${uniq()}`, poId: po.id, lines: [{ poLineNo: 1, qty: '3' }] })
  const tr = await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', note: '', lines: [{ sku: 'LED-12', qty: 1 }] })
  const b = await newest(page, `/purchase-bills?supplierId=${s.id}`)
  if (lang === 'ar') { await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl') }
  await page.setViewportSize({ width, height: 800 })
  const docs = [['quotation', '/#/sales/quotations', q.docNo], ['order', '/#/sales/orders', o.docNo], ['invoice', '/#/sales/invoices', v.docNo], ['purchase-order', '/#/procurement/orders', po.docNo], ['receipt', '/#/procurement/receipts', g.docNo], ['bill', '/#/finance/bills', b.docNo], ['transfer', '/#/inventory/transfers', tr.docNo]] as const
  for (const [name, url, no] of docs) {
    expect(no, name).toBeTruthy()
    await openRow(page, url, no); await expect(page.getByTestId('doc-steps').last()).toBeVisible()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/bar-${width}-${lang}-${name}.png` })
    expect(await cut(page), `${name} at ${width}`).toEqual([])
    // one bar, with the steps of its own chain in order
    await expect(drawer(page).getByTestId('doc-steps')).toHaveCount(1)
    if (lang === 'en') expect((await drawer(page).locator('.doc-steps li .ds-text b').allTextContents()).map(s => s.replace(/ · .*$/, ''))).toEqual(name === 'transfer' ? ['Dispatched', 'In transit', 'Received'] : ['quotation', 'order', 'invoice'].includes(name) ? ['Quotation', 'Order', 'Delivery', 'Invoice', 'Payment'] : ['Order', 'Receipt', 'Bill', 'Payment'])
  }
  await ctx.close()
})
