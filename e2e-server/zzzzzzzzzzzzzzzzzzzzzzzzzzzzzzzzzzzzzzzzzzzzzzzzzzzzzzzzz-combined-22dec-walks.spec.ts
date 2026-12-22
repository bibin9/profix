import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Combined regression of the 21-22 Dec changes, third part: whole flows as a person walks them, with part quantities, a service,
   other branches, a phone, and the setup switches. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts'); localStorage.removeItem('profix.e2e.openAfterSave') })
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const onHand = async (page: Page, sku: string, wh: string) => Number(((await get(page, '/stock')) as unknown as Row[]).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const WH = 'WH-DXB-MAIN'
/** A page opened with every branch the user works in. */
const go = async (page: Page, url: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    if (v.includes('all')) await b.selectOption('all')
  }
}
/** After Save: the draft panel, with one of each button; answers its number. */
const kept = async (page: Page, name: string) => {
  await expect(toast(page)).toContainText(/saved as draft DRF-/)
  const v = page.getByTestId('pdraft-view')
  await expect(v).toBeVisible()
  for (const b of ['edit', 'delete', 'submit']) await expect(page.getByTestId(`pdraft-${b}`)).toHaveCount(1)
  // the message that it was saved never covers the draft's own buttons, and every line says what it is
  const msg = await toast(page).boundingBox(), btn = await page.getByTestId('pdraft-submit').boundingBox()
  expect(msg!.y + msg!.height <= btn!.y || msg!.x > btn!.x + btn!.width || msg!.y >= btn!.y + btn!.height, 'the message is clear of Submit').toBe(true)
  for (const td of await page.locator('[data-testid="pdraft-lines"] tbody tr td:first-child').allInnerTexts()) expect(td.trim()).not.toMatch(/^$|^Line \d+ of the order$/)
  await shot(page, `${name}-1-draft`)
  return (await v.getAttribute('data-no'))!
}
/** Submit: the draft's buttons go, and the posted document it became opens. */
const submit = async (page: Page, name: string) => {
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  const said = await toast(page).innerText()
  const no = /posted from draft/.test(said) ? / ((?:[A-Z]+-)+\d{4}-\d+)/.exec(said)?.[1] : undefined
  expect(no, said).toBeTruthy()
  await expect(drawer(page)).toContainText(no!)
  await shot(page, `${name}-3-posted`)
  return no!
}
const openRow = async (page: Page, url: string, no: string) => {
  await go(page, url)
  const f = page.getByPlaceholder(/Filter this list|Search|Filter/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}



test.beforeEach(() => forgetBranches())
const service = async (page: Page) => { const sku = `SVC-${uniq()}`; await post(page, '/items', { sku, name: 'Site installation', uom: 'PCS', brand: 'Generic', kind: 'service', category: 'Lighting', costPrice: '0', salePrice: '150' }); return sku }

test('sales flow: a part declined quotation, its order, delivery, invoice and receipt, each saved as a draft and submitted (Owner and Finance)', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'layla')
  const svc = await service(page)
  const c = await post(page, '/customers', { name: `Flow Contracting ${uniq()}`, phone: '+971 4 555 0174', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const q = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines: [{ sku: 'LED-12', qty: 6, unitPrice: '40' }, { sku: 'SKT-13A', qty: 4, unitPrice: '15' }, { sku: svc, qty: 1, unitPrice: '150' }] })
  await go(page, '/#/sales/quotations')
  await page.getByRole('tab', { name: /^All/ }).first().click().catch(() => undefined)
  await page.getByRole('textbox', { name: 'Filter Quotations' }).fill(q.docNo)
  await page.getByRole('cell', { name: q.docNo, exact: true }).click()
  { const s = page.getByTestId('quote-submit'); if (await s.isVisible().catch(() => false)) await s.click() }
  await page.getByTestId('quote-accept').click()
  const pop = page.getByTestId('quote-accept-popup')
  await pop.getByTestId('qa-dec-1').fill('2')
  await pop.getByTestId('qa-reason-1').fill('Price too high')
  await pop.getByTestId('qa-pick-2').check()
  await pop.getByTestId('qa-bulk-reason').fill('Price too high')
  await pop.getByTestId('qa-decline-sel').click()
  await shot(page, 'flow-1-part-declined')
  await pop.getByTestId('qa-continue').click()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('4')
  await expect(page.getByTestId('qty-SKT-13A')).toHaveCount(0)
  await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-submit')).toBeVisible()
  await expect(page.getByTestId('so-deliver')).toHaveCount(0) // a draft order goes no further
  await shot(page, 'flow-2-order-draft')
  await page.getByTestId('so-submit').click()
  await expect(page.getByTestId('so-submit')).toHaveCount(0)
  const so = ((await get(page, '/sales-orders')) as unknown as Row[]).find(o => o.customerId === c.id || o.customer === c.name)!
  // part of the goods go out, then the rest
  await expect(page.getByTestId('so-deliver')).toBeVisible()
  await shot(page, 'flow-3-order-confirmed')
  await post(page, `/sales-orders/${so.id}/deliver`, { date: today(), lines: [{ lineNo: 1, qty: '3' }] })
  await signIn(page, 'arjun')
  await openRow(page, '/#/sales/orders', so.docNo)
  await expect(page.getByTestId('so-deliver')).toHaveCount(0) // Finance does not deliver
  await expect(page.getByTestId('so-invoice')).toBeVisible()
  await page.getByTestId('so-invoice').click()
  // 22 Dec (draft first everywhere): the order's invoice button saves a draft, and Submit posts it
  await kept(page, 'flow-4-invoice-of-the-part-delivered')
  await submit(page, 'flow-4-invoice-of-the-part-delivered')
  let inv: Row | undefined
  await expect.poll(async () => { inv = ((await get(page, '/sales-invoices')) as unknown as Row[]).find(i => i.customerId === c.id); return !!inv }, { timeout: 9000 }).toBe(true)
  const d = await get(page, `/sales-invoices/${inv!.id}`)
  expect((d.lines as Row[]).map(l => [l.sku, Number(l.qty)])).toEqual([['LED-12', 3], [svc, 1]])
  await go(page, '/#/finance/receipts')
  await page.getByTestId('rcpt-new').click()
  await page.getByTestId('rcpt-customer').selectOption(c.id)
  await page.getByTestId(`rcpt-tick-${inv!.docNo}`).check()
  await page.getByTestId('rcpt-save').click()
  await kept(page, 'flow-5-receipt')
  await submit(page, 'flow-5-receipt')
  expect(Number((await get(page, `/sales-invoices/${inv!.id}`)).outstanding)).toBeCloseTo(0, 2)
})

test('Abu Dhabi (Sales): an invoice draft of a service, no stock needed; + New customer inside the draft keeps what was typed', async ({ page }) => {
  await signIn(page, 'layla')
  const svc = await service(page)
  const c = await post(page, '/customers', { name: `Mussafah Fitout ${uniq()}`, phone: '+971 2 555 0175', city: 'Abu Dhabi', creditDays: 30, creditLimit: '0' })
  await signIn(page, 'aisha')
  await go(page, '/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption(c.id)
  await page.getByTestId('so-wh').selectOption('WH-AUH-MUS')
  await addItem(page, svc)
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/saved as draft DRF-/)
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(1)
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByRole('heading', { name: 'Edit sales invoice draft' })).toBeVisible()
  await page.getByTestId(`qty-${svc}`).fill('3')
  await page.getByTestId('so-customer').selectOption('__new__')
  const p = page.locator('.drawer.drawer-quick').last()
  await expect(p).toBeVisible()
  await shot(page, 'auh-1-new-customer-inside-draft')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(`qty-${svc}`)).toHaveValue('3')
  await page.getByTestId('inv-save').click()
  await expect(page.getByTestId('pdraft-lines')).toContainText('3')
  await shot(page, 'auh-2-draft')
})

test('phone: a delivery draft and its amend form fit the screen, the buttons can be reached', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Phone Trading ${uniq()}`, phone: '+971 4 555 0176', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  await page.goto('/#/finance/receipts'); await page.reload(); await ready(page)
  const inv = await post(page, '/sales-invoices', { customerId: c.id, wh: WH, date: today(), deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })
  await page.reload(); await ready(page)
  await page.getByTestId('rcpt-new').click()
  await page.getByTestId('rcpt-customer').selectOption(c.id)
  await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  await page.getByTestId('rcpt-save').click()
  await kept(page, 'phone')
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await fits()
  await expect(page.getByTestId('pdraft-submit')).toBeInViewport()
  await submit(page, 'phone')
  await page.getByTestId('posted-amend').click()
  await page.getByTestId('posted-amend-reason').fill('Phone check')
  await page.getByTestId('posted-amend-go').click()
  await expect(page.getByTestId(`rcpt-tick-${inv.docNo}`)).toBeChecked()
  await expect(drawer(page).locator('input[type=date]').first()).toBeDisabled()
  await fits()
  await shot(page, 'phone-4-amend-form')
  await ctx.close()
})

test('a post-dated cheque opens with its History', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Cheque Trading ${uniq()}`, phone: '+971 4 555 0178', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const inv = await post(page, '/sales-invoices', { customerId: c.id, wh: WH, date: today(), deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })
  const r = await post(page, '/pdcs/receive', { customerId: c.id, amount: '40', chequeNo: uniq(), bankName: 'Mashreq', chequeDate: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10), allocations: [{ invoiceId: inv.id, amount: '40' }] })
  const bad: string[] = []
  page.on('response', x => { if (x.status() >= 500) bad.push(x.url()) })
  await go(page, '/#/finance/cheques')
  await page.getByRole('row', { name: new RegExp(r.docNo) }).first().locator('td').first().click()
  await page.getByText('Ledger entries and system information').click()
  await expect(page.getByTestId('history-row').first()).toBeVisible()
  await expect(page.getByTestId('history-error')).toHaveCount(0)
  await page.getByTestId('history').scrollIntoViewIfNeeded()
  await shot(page, 'cheque-history')
  expect(bad).toEqual([])
})
