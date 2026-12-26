import { test, expect, type Locator, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* Client, 26 Dec: a discount on the whole document and a round-off typed freely (up or down), on every sales and purchase
   screen, each an entry of its own in the ledger. From the first step to the last, by the role that takes it: sales, purchase,
   returns, several documents on one, the till, prints and the choice of ledgers. Shots go to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const shot = async (page: Page, name: string, on?: Locator) => { if (!SHOTS) return; if (on) await on.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string, draftFirst = false) => {
  await page.context().clearCookies()
  await page.goto('/')
  if (draftFirst) await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts'); localStorage.removeItem('profix.e2e.openAfterSave') })
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), `${path} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const WH = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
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
  const f = page.getByPlaceholder(/Filter this list|Search|Filter/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}
const customer = (page: Page) => post(page, '/customers', { name: `Round Off Trading ${uniq()}`, phone: '+971 4 555 0190', city: 'Dubai', creditDays: 30, creditLimit: '0' })
const supplier = (page: Page) => post(page, '/suppliers', { name: `Round Off Supplies ${uniq()}`, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30 })
const order = async (page: Page, customerId: string, body: object) => { const o = await post(page, '/sales-orders', { customerId, wh: WH, date: today(), ...body }); await post(page, `/sales-orders/${o.id}/confirm`); return o }
const buy = async (page: Page, supplierId: string, body: object) => { const o = await post(page, '/purchase-orders', { supplierId, wh: WH, date: today(), expectedDate: today(), ...body }); if (o.status === 'draft') await post(page, `/purchase-orders/${o.id}/confirm`); return o }
const newest = async (page: Page, path: string) => { const r = await get(page, path); const rows = (Array.isArray(r) ? r : r.rows) as Row[]; return rows.sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0]! }
const amount = async (l: Locator) => Number((await l.innerText()).replace(/[^\d.]/g, ''))
/** The ledger entries on the open document: each account with its debit and credit. */
const entries = async (page: Page) => {
  const box = page.getByTestId('record-details').last()
  await expect(box).toBeAttached()
  if (!(await box.locator('table').first().isVisible().catch(() => false))) await box.getByTestId('record-details-toggle').click()
  const t = box.locator('table').first()
  await expect(t).toBeVisible()
  const rows = await t.locator('tbody tr').evaluateAll(rs => rs.map(r => [...r.querySelectorAll('td')].map(c => c.textContent!.trim())))
  const n = (s?: string) => Number((s ?? '').replace(/[^\d.]/g, '') || 0)
  return { t, of: (re: RegExp) => rows.filter(r => re.test(r[0]!)).map(r => [n(r[1]), n(r[2])]) }
}
const DISC = /Discount Allowed/, GOT = /Discount Received/, ROUND = /Rounding/
test.beforeEach(() => forgetBranches())

test('sales, first to last: quotation (Sales) → order → invoice (Finance) → ledger → credit note', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await customer(page)
  if (!(await page.request.get('/api/items/TD-FIT')).ok()) await post(page, '/items', { sku: 'TD-FIT', name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '100', stdCost: '0' })
  await signIn(page, 'aisha')
  await go(page, '/#/sales/quotations')
  await page.getByTestId('quote-new').or(page.getByTestId('quote-first')).first().click()
  await drawer(page).getByTestId('qn-customer').selectOption(c.id)
  await drawer(page).getByTestId('qn-wh').selectOption(WH)
  await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('10'); await page.getByTestId('amt-LED-12').fill('40')
  await addItem(page, 'TD-FIT'); await page.getByTestId('qty-TD-FIT').fill('2'); await page.getByTestId('amt-TD-FIT').fill('100') // a service: no stock
  await page.getByTestId('qn-discount').fill('50')
  await expect(page.getByTestId('qn-total')).toContainText('577.50') // 600 - 50 + 27.50
  await page.getByTestId('qn-round-off-nearest').click()
  await expect(page.getByTestId('qn-total')).toContainText('578.00')
  // the customer wants it down instead: the sign changes, then another amount altogether
  await page.getByTestId('qn-round-off-sign').click()
  await expect(page.getByTestId('qn-total')).toContainText('577.00')
  await shot(page, 'td-01-quotation-form', page.getByTestId('qn-total'))
  await page.getByTestId('qn-save').click()
  await expect(page.getByTestId('quote-view-round-off')).toContainText('0.50')
  await expect(page.getByTestId('quote-view-discount')).toContainText('50.00')
  await shot(page, 'td-02-quotation-saved', page.getByTestId('quote-view-discount'))
  const q = await newest(page, '/quotations')
  if (q.status === 'draft') await post(page, `/quotations/${q.id}/submit`)
  const conv = await post(page, `/quotations/${q.id}/convert`)
  const o = await get(page, `/sales-orders/${conv.salesOrderId ?? conv.soId ?? conv.id}`)
  if (o.status === 'draft') await post(page, `/sales-orders/${o.id}/confirm`)
  await openRow(page, '/#/sales/orders', o.docNo)
  await expect(page.getByTestId('so-view-discount')).toContainText('50.00'); await expect(page.getByTestId('so-view-round-off')).toContainText('0.50')
  await shot(page, 'td-03-order-carries-both', page.getByTestId('so-view-discount'))
  await signIn(page, 'layla')
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
  // Finance invoices it and settles on "11 off"
  await signIn(page, 'arjun')
  await openRow(page, '/#/sales/orders', o.docNo)
  if (!(await page.getByTestId('so-invoice-edit').isVisible())) await page.getByTestId('foot-more').click()
  await page.getByTestId('so-invoice-edit').click()
  await expect(page.getByTestId('so-inv-discount')).toHaveValue('50')
  await expect(page.getByTestId('so-inv-round-off')).toHaveValue('0.5')
  await expect(page.getByTestId('so-inv-total')).toContainText('577.00')
  await page.getByTestId('so-inv-round-off').fill('11')
  await expect(page.getByTestId('so-inv-total')).toContainText('566.50')
  await shot(page, 'td-04-invoice-form-round-off-11', page.getByTestId('so-inv-total'))
  await page.getByTestId('so-inv-edit-post').click()
  await expect(toast(page)).toContainText(/INV-/)
  const v = await newest(page, `/sales-invoices?customerId=${c.id}`)
  const full = await get(page, `/sales-invoices/${v.id}`)
  expect([Number(full.vat), Number(full.total)]).toEqual([27.5, 566.5])
  await openRow(page, '/#/sales/invoices', v.docNo)
  await expect(page.getByTestId('inv-doc-discount')).toContainText('50.00'); await expect(page.getByTestId('inv-round-off')).toContainText('11.00')
  await shot(page, 'td-05-invoice', page.getByTestId('inv-round-off'))
  const e = await entries(page)
  expect(e.of(DISC)).toEqual([[50, 0]]); expect(e.of(ROUND)).toEqual([[11, 0]])
  await shot(page, 'td-06-invoice-ledger-entries', e.t)
  // all of it back: the credit note gives back the same two amounts and the invoice is clear
  await page.getByTestId('inv-return').or(page.getByTestId('inv-reverse')).first().click()
  await page.getByTestId('srn-qty-LED-12').fill('10'); await page.getByTestId('srn-qty-TD-FIT').fill('2')
  await expect(page.getByTestId('srn-total')).toContainText('566.50')
  await page.getByTestId('srn-reason').fill('Job cancelled')
  await shot(page, 'td-07-credit-note-form', page.getByTestId('srn-totals'))
  await page.getByTestId('srn-save').click()
  await expect(page.getByTestId('srn-save')).toHaveCount(0)
  expect(Number((await get(page, `/sales-invoices/${v.id}`)).outstanding)).toBe(0)
  await openRow(page, '/#/sales/invoices', v.docNo)
  await page.getByTestId('inv-print').click()
  const paper = page.getByTestId('doc-preview')
  await expect(paper).toContainText(/round off/i); await expect(paper).toContainText('566.50')
  await shot(page, 'td-08-invoice-print')
})

test('purchase, first to last: order → goods → bill (Finance) → ledger; the discount in Discount Received, stock at full cost', async ({ page }) => {
  await signIn(page, 'layla')
  const s = await supplier(page)
  await go(page, '/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/i }).first().click()
  await drawer(page).getByTestId('po-supplier').selectOption(s.id)
  await addItem(page, 'SWT-1G'); await page.getByTestId('qty-SWT-1G').fill('10'); await page.getByTestId('amt-SWT-1G').fill('30')
  await expect(page.getByTestId('po-round-off')).toBeVisible()
  await page.getByTestId('po-round-off').fill('-0.75')
  await shot(page, 'td-10-purchase-order-form', page.getByTestId('po-round-off'))
  const po = await buy(page, s.id, { docDiscount: '20', roundOff: '0.6', lines: [{ sku: 'SWT-1G', qty: '10', unitPrice: '30' }] }) // 280 + 14 + 0.60
  await openRow(page, '/#/procurement/orders', po.docNo)
  await expect(page.getByTestId('po-view-round-off')).toContainText('0.60')
  await shot(page, 'td-11-purchase-order', page.getByTestId('po-view-round-off'))
  await post(page, `/purchase-orders/${po.id}/receive`, { date: today() })
  await signIn(page, 'arjun')
  await openRow(page, '/#/procurement/orders', po.docNo)
  await page.getByTestId('po-bill').first().click()
  await page.getByTestId('bill-ref').fill(`TD-${uniq()}`)
  await expect(page.getByTestId('bill-doc-discount')).toHaveValue('20')
  await expect(page.getByTestId('bill-doc-round-off')).toHaveValue('0.6')
  await page.getByTestId('bill-doc-round-off').fill('6.1')
  await expect(page.getByTestId('bill-doc-total')).toContainText('300.10')
  await shot(page, 'td-12-bill-form', page.getByTestId('bill-doc-total'))
  await page.getByTestId('bill-save').click()
  await expect(page.getByTestId('bill-save')).toHaveCount(0)
  const b = await newest(page, `/purchase-bills?supplierId=${s.id}`)
  expect(Number(b.total)).toBe(300.1)
  await openRow(page, '/#/finance/bills', b.docNo)
  await expect(page.getByTestId('bill-view-discount')).toContainText('20.00'); await expect(page.getByTestId('bill-view-round-off')).toContainText('6.10')
  await shot(page, 'td-13-bill', page.getByTestId('bill-view-round-off'))
  const e = await entries(page)
  expect(e.of(GOT)).toEqual([[0, 20]]); expect(e.of(ROUND)).toEqual([[6.1, 0]])
  await shot(page, 'td-14-bill-ledger-entries', e.t)
  await signIn(page, 'layla')
  await openRow(page, '/#/procurement/orders', po.docNo)
  await page.getByTestId('po-return').click()
  await page.getByTestId('prn-qty-SWT-1G').fill('10'); await page.getByTestId('prn-reason').fill('Wrong rating delivered')
  await expect(page.getByTestId('prn-total')).toContainText('300.10')
  await shot(page, 'td-15-purchase-return-form', page.getByTestId('prn-totals'))
  await page.getByTestId('prn-save').click(); await expect(page.getByTestId('prn-save')).toHaveCount(0)
  expect(Number((await newest(page, `/purchase-bills?supplierId=${s.id}`)).outstanding)).toBe(0)
})

test('a direct bill of items and an expense bill (Finance)', async ({ page }) => {
  await signIn(page, 'layla'); const s = await supplier(page)
  await signIn(page, 'arjun')
  for (const mode of ['items', 'expense'] as const) {
    await go(page, '/#/finance/bills')
    await page.getByTestId('bill-new').click()
    await page.getByTestId('bill-ref').fill(`TD-${uniq()}`)
    if (mode === 'items') {
      await page.getByTestId('bill-mode-items').click()
      await page.getByTestId('bill-items-supplier').selectOption(s.id)
      await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('5'); await page.getByTestId('amt-LED-12').fill('40')
      await page.getByTestId('bill-items-discount').fill('30'); await page.getByTestId('bill-items-round-off').fill('-0.5')
      await expect(page.getByTestId('bill-items-grand')).toContainText('178.00') // 170 + 8.50 - 0.50
      await shot(page, 'td-20-items-bill', page.getByTestId('bill-items-grand'))
    } else {
      await page.getByRole('tab', { name: /Expense/ }).click()
      await page.getByTestId('bill-supplier').selectOption(s.id)
      await page.getByTestId('bill-net').fill('100')
      await page.getByTestId('bill-exp-discount').fill('10'); await page.getByTestId('bill-exp-round-off-sign').click(); await page.getByTestId('bill-exp-round-off').fill('0.5') // it starts as taking off: + first
      await expect(page.getByTestId('bill-exp-total')).toContainText('95.00') // 90 + 4.50 + 0.50
      await shot(page, 'td-21-expense-bill', page.getByTestId('bill-exp-total'))
    }
    await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
    const b = await newest(page, `/purchase-bills?supplierId=${s.id}`)
    expect(Number(b.total)).toBe(mode === 'items' ? 178 : 95)
    await openRow(page, '/#/finance/bills', b.docNo)
    const e = await entries(page)
    expect(e.of(GOT)).toEqual([[0, mode === 'items' ? 30 : 10]]); expect(e.of(ROUND)).toEqual([mode === 'items' ? [0, 0.5] : [0.5, 0]])
    await shot(page, `td-22-${mode}-bill-ledger-entries`, e.t)
  }
})

test('part quantities: the first invoice takes its share of the discount, the last one the rest and the round-off', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await customer(page), o = await order(page, c.id, { docDiscount: '60', roundOff: '-0.4', lines: [{ sku: 'LED-12', qty: '10', unitPrice: '40' }, { sku: 'SWT-1G', qty: '10', unitPrice: '20' }] })
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today(), lines: [{ lineNo: 1, qty: '3' }] })
  await signIn(page, 'aisha')
  await openRow(page, '/#/sales/orders', o.docNo)
  if (!(await page.getByTestId('so-invoice-edit').isVisible())) await page.getByTestId('foot-more').click()
  await page.getByTestId('so-invoice-edit').click()
  await expect(page.getByTestId('so-inv-discount')).toHaveValue('12')
  await expect(page.getByTestId('so-inv-round-off')).toHaveValue('')
  await expect(page.getByTestId('so-inv-total')).toContainText('113.40')
  await shot(page, 'td-30-part-invoice', page.getByTestId('so-inv-total'))
  await page.getByTestId('so-inv-edit-post').click(); await expect(toast(page)).toContainText(/INV-/)
  await signIn(page, 'layla'); await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
  await signIn(page, 'aisha')
  await openRow(page, '/#/sales/orders', o.docNo)
  if (!(await page.getByTestId('so-invoice-edit').isVisible())) await page.getByTestId('foot-more').click()
  await page.getByTestId('so-invoice-edit').click()
  await expect(page.getByTestId('so-inv-discount')).toHaveValue('48')
  await expect(page.getByTestId('so-inv-round-off')).toHaveValue('0.4')
  await expect(page.getByTestId('so-inv-total')).toContainText('453.20')
  await shot(page, 'td-31-last-invoice', page.getByTestId('so-inv-total'))
})

test('several orders on one invoice, and several purchase orders on one bill (Owner)', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await customer(page), s = await supplier(page)
  for (const ro of ['-0.4', '0.3']) {
    const o = await order(page, c.id, { docDiscount: '6', roundOff: ro, lines: [{ sku: 'LED-12', qty: '5', unitPrice: '40' }] }); await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
    const p = await buy(page, s.id, { docDiscount: '6', roundOff: ro, lines: [{ sku: 'LED-12', qty: '5', unitPrice: '20' }] }); await post(page, `/purchase-orders/${p.id}/receive`, { date: today() })
  }
  await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await drawer(page).getByTestId('so-customer').selectOption(c.id)
  await page.getByTestId('pending-invoice').click()
  await drawer(page).getByTestId('so-multi-pick-all').check()
  await expect(page.getByTestId('so-multi-round-off')).toHaveValue('0.1')
  await expect(page.getByTestId('so-multi-value')).toContainText('407.30') // 388 + 19.40 - 0.10
  await shot(page, 'td-40-two-orders-one-invoice', page.getByTestId('so-multi-value'))
  await go(page, '/#/masters/suppliers'); await page.getByRole('row', { name: new RegExp(s.name) }).first().click()
  await drawer(page).getByTestId('pending-bill-party').click()
  await drawer(page).getByTestId('bill-multi-pick-all').check()
  await expect(page.getByTestId('bill-multi-round-off')).toHaveValue('0.1')
  await shot(page, 'td-41-two-orders-one-bill', page.getByTestId('bill-multi-round-off'))
})

test('the till: a discount on the whole sale and the round-off on the receipt', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/#/settings/company') // the sample company does no retail until the owner ticks it
  if (await page.getByTestId('industry-retail').getAttribute('aria-pressed') !== 'true') { await page.getByTestId('industry-retail').click(); await expect(toast(page)).toContainText('Retail added') }
  await go(page, '/#/sales/pos')
  await expect(page.getByTestId('pos-newtill').or(page.getByTestId('pos-open')).first()).toBeVisible()
  if (await page.getByTestId('pos-till-name').isVisible().catch(() => false)) { await page.getByTestId('pos-till-name').fill('Round off till'); await page.getByTestId('pos-till-wh').selectOption(WH); await page.getByTestId('pos-till-add').click() }
  await page.getByTestId('pos-float').fill('100'); await page.getByTestId('pos-open').click()
  await page.getByTestId('pos-scan').fill('BLB-09'); await page.getByTestId('pos-scan').press('Enter')
  const was = await amount(page.getByTestId('pos-total'))
  await page.getByTestId('pos-discount').fill('1')
  await expect(page.getByTestId('pos-total')).toContainText((was - 1.05).toFixed(2))
  const near = page.getByTestId('pos-round-off-nearest'); if (await near.isVisible()) await near.click()
  const total = await amount(page.getByTestId('pos-total')); expect(total % 1).toBe(0)
  await shot(page, 'td-50-till')
  await page.getByTestId('pos-cash').fill(String(total)); await page.getByTestId('pos-charge').click()
  await expect(page.getByTestId('pos-last')).toBeVisible()
  await shot(page, 'td-51-till-receipt')
  const v = await newest(page, '/sales-invoices')
  expect(Number(v.total)).toBe(total)
})

test('Settings: the ledgers can be changed by the administrator, and the next invoice posts there; others see them only', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/#/settings/company')
  const sel = page.getByTestId('adj-ledger-round-off')
  await sel.scrollIntoViewIfNeeded()
  await shot(page, 'td-60-ledgers', sel)
  const was = await sel.inputValue()
  const other = await sel.locator('option').evaluateAll((o, w) => o.map(x => (x as HTMLOptionElement).value).find(v => /^\d+$/.test(v) && v !== w)!, was)
  await sel.selectOption(other); await page.getByTestId('adj-ledger-save').click(); await expect(toast(page)).toContainText('Ledgers saved')
  const c = await customer(page)
  const v = await post(page, '/sales-invoices', { customerId: c.id, wh: WH, date: today(), roundOff: '-0.5', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] })
  await openRow(page, '/#/sales/invoices', v.docNo)
  expect((await entries(page)).of(ROUND)).toEqual([])
  await go(page, '/#/settings/company')
  await page.getByTestId('adj-ledger-round-off').selectOption(was); await page.getByTestId('adj-ledger-save').click(); await expect(toast(page)).toContainText('Ledgers saved')
})

test('draft first: the draft of an invoice keeps what was typed; another branch works the same; Warehouse sees no invoice button', async ({ page }) => {
  await signIn(page, 'layla', true)
  const c = await customer(page), o = await order(page, c.id, { wh: SHJ, docDiscount: '5', lines: [{ sku: 'SWT-1G', qty: '2', unitPrice: '40' }] })
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
  await openRow(page, '/#/sales/orders', o.docNo)
  if (!(await page.getByTestId('so-invoice-edit').isVisible())) await page.getByTestId('foot-more').click()
  await page.getByTestId('so-invoice-edit').click()
  await page.getByTestId('so-inv-round-off').fill('-0.25')
  await page.getByTestId('so-inv-edit-post').click()
  await expect(page.getByTestId('pdraft-amount')).toContainText('78.50') // 75 + 3.75 - 0.25
  await shot(page, 'td-70-draft')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('so-inv-round-off')).toHaveValue('0.25'); await expect(page.getByTestId('so-inv-discount')).toHaveValue('5')
  await page.getByTestId('so-inv-edit-cancel').click()
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  expect(Number((await newest(page, `/sales-invoices?customerId=${c.id}`)).total)).toBe(78.5)
  await signIn(page, 'yousuf', true)
  await openRow(page, '/#/sales/orders', o.docNo).catch(() => {})
  await expect(page.getByTestId('so-invoice-edit')).toHaveCount(0)
})

test('returns without a document: the credit note (Finance) and the debit note (Owner) take both amounts', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await customer(page), s = await supplier(page)
  for (const [side, url, party] of [['srn', '/#/sales/returns', c], ['prn', '/#/procurement/returns', s]] as const) {
    await go(page, url)
    await page.getByTestId(`${side}-new`).click(); await page.getByTestId('pick-without-btn').click()
    await page.getByTestId('ret-party').selectOption(party.id); await page.getByTestId('ret-wh').selectOption(WH); await page.getByTestId('ret-reason').fill('Surplus returned')
    await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('2'); await page.getByTestId('amt-LED-12').fill('50')
    await page.getByTestId(`${side}-direct-discount`).fill('10'); await page.getByTestId(`${side}-direct-round-off`).fill('0.5')
    await expect(page.getByTestId(`${side}-direct-total`)).toContainText('94.00') // 90 + 4.50 - 0.50
    await shot(page, `td-80-${side}-direct`, page.getByTestId(`${side}-direct-total`))
    await page.getByTestId(`${side}-direct-save`).click(); await expect(toast(page)).toContainText('94.00')
  }
})

test('several quotations on one order: the discounts and round-offs add up, and can be changed there (Sales)', async ({ page }) => {
  await signIn(page, 'layla'); const c = await customer(page)
  for (const ro of ['-0.4', '0.3']) await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, docDiscount: '6', roundOff: ro, lines: [{ sku: 'LED-12', qty: '5', unitPrice: '40' }] })
  await signIn(page, 'aisha')
  await go(page, '/#/masters/customers'); await page.getByRole('row', { name: new RegExp(c.name) }).first().click()
  await drawer(page).getByTestId('pending-quotes-party').click()
  await drawer(page).getByTestId('quote-multi-pick-all').check()
  await expect(page.getByTestId('quote-multi-discount')).toHaveValue('12'); await expect(page.getByTestId('quote-multi-round-off')).toHaveValue('0.1')
  await page.getByTestId('quote-multi-round-off').fill('0.4')
  await expect(page.getByTestId('quote-multi-value')).toContainText('407.00') // 388 + 19.40 - 0.40
  await shot(page, 'td-81-two-quotations', page.getByTestId('quote-multi-value'))
  await page.getByTestId('quote-multi-save').click(); await expect(toast(page)).toContainText('made from quotations')
  expect(Number((await newest(page, `/sales-orders?customerId=${c.id}`)).total)).toBe(407)
})

test('on a phone the boxes fit', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: { cookies: [], origins: [] } }), page = await ctx.newPage()
  await signIn(page, 'layla')
  const c = await customer(page), o = await order(page, c.id, { docDiscount: '5', roundOff: '-0.25', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] })
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
  await openRow(page, '/#/sales/orders', o.docNo)
  if (!(await page.getByTestId('so-invoice-edit').isVisible())) await page.getByTestId('foot-more').click()
  await page.getByTestId('so-invoice-edit').click()
  await expect(page.getByTestId('so-inv-total')).toContainText('36.50') // 35 + 1.75 - 0.25
  await shot(page, 'td-90-phone', page.getByTestId('so-inv-total'))
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await ctx.close()
})

/** Client, 26 Dec: nothing congested on phones. Every box, button and figure in the panel is on the screen and none lies on another. */
const congested = (at: Locator) => at.evaluate(e => {
  const panel = (e.closest('.paper-totals, .totals, .postings, .drawer-next, .drawer-head') ?? e.parentElement!) as HTMLElement, bad: string[] = []
  const els = [...panel.querySelectorAll<HTMLElement>('input, button, span, b, td')].filter(x => !x.children.length && x.offsetWidth)
  const name = (x: HTMLElement) => x.dataset.testid || x.textContent || x.tagName
  const box = els.map(x => x.getBoundingClientRect())
  els.forEach((x, i) => {
    const a = box[i]!
    if (a.left < -1 || a.right > innerWidth + 1) bad.push(`off the screen: ${name(x)}`)
    els.slice(i + 1).forEach((y, j) => { const b = box[i + 1 + j]!; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(`${name(x)} on ${name(y)}`) })
  })
  return bad
})
test('on a small phone every form and document has room (Sales, Purchase, Finance)', async ({ browser }) => {
  test.setTimeout(120_000)
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, storageState: { cookies: [], origins: [] } }), page = await ctx.newPage()
  const roomy = async (id: string, shown: string) => { await expect(page.getByTestId(id).first()).toBeVisible(); await shot(page, `td-91-phone-${shown}`, page.getByTestId(id).first()); expect(await congested(page.getByTestId(id).first()), shown).toEqual([]) }
  await signIn(page, 'layla'); const c = await customer(page), s = await supplier(page)
  const big = { docDiscount: '1234.5', roundOff: '-11.25', lines: [{ sku: 'LED-12', qty: '10', unitPrice: '1234.56' }] }
  const o = await order(page, c.id, big), po = await buy(page, s.id, big)
  await openRow(page, '/#/sales/orders', o.docNo)
  await roomy('so-view-round-off', 'order')
  // the next steps keep their names in one piece
  expect(await page.getByTestId('drawer-next').locator('.btn:visible').evaluateAll(b => b.filter(x => x.getBoundingClientRect().height > 50 || x.scrollWidth > x.clientWidth + 1).length)).toBe(0)
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today() })
  const v = await post(page, `/sales-orders/${o.id}/invoice`, { date: today() })
  await openRow(page, '/#/sales/invoices', v.docNo)
  await roomy('inv-round-off', 'invoice'); await entries(page); await roomy('server-postings', 'ledger')
  await post(page, `/purchase-orders/${po.id}/receive`, { date: today() })
  await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-bill').first().click()
  await roomy('bill-doc-round-off', 'bill-from-order')
  await page.getByTestId('bill-ref').fill(`TD-${uniq()}`); await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
  // Save keeps a draft, as for every user; Submit posts it
  await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await openRow(page, '/#/finance/bills', (await newest(page, `/purchase-bills?supplierId=${s.id}`)).docNo); await roomy('bill-view-round-off', 'bill')
  await ctx.close()
})
