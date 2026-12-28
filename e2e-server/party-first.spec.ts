import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { get, go, post, signIn, KPW, PW } from './acceptance-helpers'

/* Owner, 28 Dec 2026: no document lists every pending order up front. The customer or supplier is chosen first, then only their
   pending orders show; and the one chosen is shown with contact, phone, email, address and TRN, on purchases as on sales. */
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.use({ actionTimeout: 10_000 })
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/party-first'
mkdirSync(SHOTS, { recursive: true })
const n = String(Date.now()).slice(-6), DXB = 'WH-DXB-MAIN', PHONE = { width: 390, height: 844 }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const dr = (page: Page) => page.locator('.drawer').last()
const at = (page: Page, id: string) => dr(page).getByTestId(id)
const texts = (page: Page, id: string) => at(page, id).locator('option').allInnerTexts()
/** Nothing in the open form runs out of its box or off the screen. */
const fits = async (page: Page, what: string) => {
  const m = await dr(page).evaluate(e => { const b = e.querySelector('.drawer-body') ?? e
    return { side: b.scrollWidth - b.clientWidth, off: [...e.querySelectorAll('.paper-cust, .paper-cust span, .info-note, .info-note select, .field select')].filter(x => x.getClientRects().length && (x.getBoundingClientRect().right > innerWidth + 1 || x.getBoundingClientRect().left < -1)).length,
      spill: [...e.querySelectorAll<HTMLElement>('.paper-cust')].filter(x => x.scrollWidth > x.clientWidth + 1).length } })
  expect(m, what).toEqual({ side: 0, off: 0, spill: 0 })
}
/** The form on the desktop and on a phone. */
const both = async (page: Page, name: string, see?: string) => {
  const v = page.viewportSize()!
  for (const [w, size] of [['desktop', v], ['phone', PHONE]] as const) {
    await page.setViewportSize(size); if (see) await at(page, see).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300); await fits(page, `${name} ${w}`); await page.screenshot({ path: `${SHOTS}/${name}-${w}.png` })
  }
  await page.setViewportSize(v)
}
const card = async (page: Page, type: 'customers' | 'suppliers', p: Row) => {
  const c = at(page, `party-card-${type}`)
  for (const x of [p.name, p.contact, p.email, p.address, 'PO Box 4410', `TRN ${p.trn}`]) await expect(c).toContainText(x)
  await expect(c.getByTestId('party-card-phone')).toContainText('555 01')
}

const PLACE = { address: 'Warehouse 14, Street 22, Al Quoz Industrial Area 3', city: 'Dubai', poBox: '4410', creditDays: 30 }
let c1: Row, c2: Row, s1: Row, s2: Row, o1: Row, o1b: Row, o2: Row, held: Row, q1: Row, q2: Row, e1: Row, e2: Row, p1: Row, p2: Row, r1: Row, r2: Row
test('set up: two customers and two suppliers, each with pending documents', async ({ page }) => {
  await signIn(page, 'layla')
  const party = async (kind: string, name: string, i: number) => { const x = { name: `${name} ${n} LLC`, contact: 'Mariam Saleh', phone: `+971 4 555 01${i}0`, email: `accounts${i}@${name.split(' ')[0]!.toLowerCase()}.example`, trn: `100${n}12345${i}`, ...PLACE }; return { ...x, ...await post(page, `/${kind}`, x) } }
  c1 = await party('customers', 'Falcon Building Materials and General Trading', 1); c2 = await party('customers', 'Harbour Lights', 2)
  s1 = await party('suppliers', 'Orion Cables and Electrical Equipment Trading', 3); s2 = await party('suppliers', 'Meridian Tools', 4)
  const order = async (c: Row, deliver: boolean) => { const r = await post(page, '/sales-orders', { customerId: c.id, wh: DXB, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '40' }] }), o = r.so ?? r
    await post(page, `/sales-orders/${o.id}/confirm`, {}); if (deliver) await post(page, `/sales-orders/${o.id}/deliver`, {}); return o as Row }
  o1 = await order(c1, true); o1b = await order(c1, true); held = await order(c1, false); o2 = await order(c2, true)
  const quote = async (c: Row) => { const q = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: DXB, lines: [{ sku: 'LED-12', qty: 3, unitPrice: '39' }] }); return q }
  q1 = await quote(c1); q2 = await quote(c2)
  const enquiry = (c: Row) => post(page, '/enquiries', { customerId: c.id, source: 'Email', subject: `Panels ${n}`, owner: 'Layla', wh: DXB, lines: [{ sku: 'LED-12', qty: '3', unitPrice: '20' }] })
  e1 = await enquiry(c1); e2 = await enquiry(c2)
  const po = async (s: Row, got: boolean) => { const o = await post(page, '/purchase-orders', { supplierId: s.id, wh: DXB, lines: [{ sku: 'MCB-32', qty: 6, unitPrice: '20' }] }); await post(page, `/purchase-orders/${o.id}/confirm`, {}); if (got) await post(page, `/purchase-orders/${o.id}/receive`, {}); return o }
  // a warehouse user of Dubai only
  const mail = 'zayd@marwacoast.example'
  if (!(await get(page, '/users') as unknown as Row[]).some(u => u.email === mail)) {
    await post(page, '/users', { email: mail, name: 'Zayd Omar', roleId: 'warehouse', branches: ['BR-DXB'], password: 'Profix-start-2026' })
    await page.context().clearCookies(); await post(page, '/auth/login', { email: mail, password: 'Profix-start-2026' }); await post(page, '/auth/change-password', { current: 'Profix-start-2026', next: KPW }); await signIn(page, 'layla')
  }
  r1 = await po(s1, true); r2 = await po(s2, true); p1 = await po(s1, false); p2 = await po(s2, false)
})

for (const who of ['layla', 'aisha']) test(`${who}: a new invoice offers orders only once the customer is chosen, and only theirs`, async ({ page }) => {
  await signIn(page, who); await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await expect(at(page, 'so-customer')).toBeVisible(); await expect(at(page, 'inv-copy-so')).toHaveCount(0); await both(page, `${who}-01-invoice-before-customer`)
  await at(page, 'so-customer').selectOption(c1.id)
  const list = (await texts(page, 'inv-copy-so-pick')).join('|'); for (const o of [o1, o1b]) expect(list).toContain(o.docNo)
  expect(list).not.toContain(o2.docNo); expect(list, 'nothing went out on it yet').not.toContain(held.docNo)
  await expect(at(page, 'so-cust-card')).toContainText(PLACE.address); await expect(at(page, 'pending-note-invoice')).toContainText('orders waiting to be invoiced'); await both(page, `${who}-02-invoice-customer-chosen`)
  await at(page, 'so-customer').selectOption(c2.id); await expect(at(page, 'inv-copy-so-pick').locator('option', { hasText: o2.docNo })).toHaveCount(1); expect((await texts(page, 'inv-copy-so-pick')).join()).not.toContain(o1.docNo)
  await at(page, 'so-customer').selectOption(''); await expect(at(page, 'inv-copy-so')).toHaveCount(0)
  await at(page, 'so-customer').selectOption(c2.id); await at(page, 'inv-copy-so-pick').selectOption(o2.id); await expect(dr(page)).toContainText(o2.docNo); await expect(at(page, 'so-invoice')).toBeVisible()
})

test('aisha: an order whose invoice already waits as a draft is not offered again', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts') })
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'so', id: o1b.id }))}#/home`); await at(page, 'so-invoice').click()
  await expect.poll(async () => (await get(page, '/posting-drafts')).drafts.filter((x: Row) => x.docType === 'invoice' && x.sourceIds?.includes(o1b.id)).length).toBe(1)
  await go(page, '/#/sales/invoices'); await page.reload(); await page.getByTestId('inv-new').click(); await at(page, 'so-customer').selectOption(c1.id)
  await expect(at(page, 'inv-copy-so-pick').locator('option', { hasText: o1.docNo })).toHaveCount(1); await expect(at(page, 'inv-copy-so-pick').locator('option', { hasText: o1b.docNo })).toHaveCount(0)
})

test('aisha: a new order offers quotations, and a new quotation offers enquiries, only of the customer chosen', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: 'New sales order' }).first().click()
  await expect(at(page, 'so-customer')).toBeVisible(); await expect(at(page, 'so-copy-quote')).toHaveCount(0)
  await at(page, 'so-customer').selectOption(c1.id); const qs = (await texts(page, 'so-copy-quote-pick')).join(); expect(qs).toContain(q1.docNo); expect(qs).not.toContain(q2.docNo); await both(page, '03-order-customer-chosen')
  await go(page, '/#/sales/quotations'); await page.reload(); await page.getByTestId('quote-new').click(); await at(page, 'qn-mode-enquiry').click()
  await expect(at(page, 'qn-enquiry')).toBeDisabled(); expect((await texts(page, 'qn-enquiry')).join()).toBe('Choose the customer first'); await both(page, '04-quotation-before-customer')
  await at(page, 'qn-enq-customer').selectOption(c1.id); await expect(at(page, 'qn-enquiry')).toHaveValue(e1.id); expect((await texts(page, 'qn-enquiry')).join()).not.toContain(e2.docNo)
  await expect(at(page, 'qty-LED-12')).toHaveValue('3'); await card(page, 'customers', c1); await both(page, '05-quotation-from-their-enquiry')
  // the customer stays when the way to start changes
  await at(page, 'qn-mode-direct').click(); await expect(at(page, 'qn-customer')).toHaveValue(c1.id); await card(page, 'customers', c1); await at(page, 'qn-mode-enquiry').click(); await expect(at(page, 'qn-enquiry')).toHaveValue(e1.id)
  await at(page, 'qn-save').click(); await expect(page.locator('.toast').last()).toContainText(/QT-/)
})

for (const who of ['layla', 'arjun']) test(`${who}: a new bill lists orders only once the supplier is chosen, with the supplier's details`, async ({ page }) => {
  await signIn(page, who); await go(page, '/#/finance/bills'); await page.getByTestId('bill-new').click(); await dr(page).getByRole('tab', { name: 'Match a purchase order' }).click()
  await expect(at(page, 'bill-po')).toBeDisabled(); expect((await texts(page, 'bill-po')).join()).toBe('Choose the supplier first'); await expect(at(page, 'bill-grn-links')).toHaveCount(0); await both(page, `${who}-06-bill-before-supplier`)
  await at(page, 'bill-po-supplier').selectOption(s1.id); await expect(at(page, 'bill-po')).toHaveValue(r1.id); expect((await texts(page, 'bill-po')).join()).not.toContain(r2.docNo)
  await card(page, 'suppliers', s1); await expect(at(page, 'bill-po-lines')).toContainText('MCB-32'); await both(page, `${who}-07-bill-supplier-chosen`)
  await dr(page).getByRole('tab', { name: 'Items (no PO)' }).click(); await expect(at(page, 'bill-items-supplier')).toHaveValue(s1.id); await card(page, 'suppliers', s1)
  await dr(page).getByRole('tab', { name: 'Expense (no PO)' }).click(); await card(page, 'suppliers', s1)
})

test('layla: a new purchase order shows the supplier\'s details, in Arabic too', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await expect(at(page, 'party-card-suppliers')).toHaveCount(0); await at(page, 'po-supplier').selectOption(s1.id); await card(page, 'suppliers', s1); await expect(at(page, 'party-balance-suppliers')).toBeVisible(); await both(page, '08-purchase-order-supplier')
  // in Arabic the phone still reads left to right
  await go(page, '/#/procurement/orders'); await page.reload(); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.getByRole('button', { name: 'أمر شراء جديد' }).first().click(); await at(page, 'po-supplier').selectOption(s1.id); await expect(at(page, 'party-card-phone')).toHaveCSS('direction', 'ltr'); await both(page, '08-purchase-order-supplier-arabic')
  await at(page, 'po-supplier').selectOption(s2.id); await expect(at(page, 'party-card-suppliers')).toContainText(s2.name)
})

for (const who of ['layla', 'zayd']) test(`${who}: a new goods receipt lists orders only of the supplier chosen; a typed number finds its order`, async ({ page }) => {
  await signIn(page, who, who === 'zayd' ? KPW : PW); await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click()
  await expect(at(page, 'pick-none')).toContainText('Choose the supplier'); await expect(at(page, 'pick-list')).toHaveCount(0); await both(page, `${who}-09-receipt-before-supplier`)
  await at(page, 'pick-party').selectOption(s1.id); await expect(at(page, `pick-${p1.docNo}`)).toBeVisible(); await expect(at(page, `pick-${p2.docNo}`)).toHaveCount(0); await both(page, `${who}-10-receipt-supplier-chosen`)
  await at(page, 'pick-party').selectOption(''); await at(page, 'pick-filter').fill(p2.docNo); await expect(at(page, 'pick-list').locator('tbody tr')).toHaveCount(1)
  await at(page, 'pick-party').selectOption(s1.id); await expect(at(page, 'pick-none')).toContainText('Nothing here matches'); await at(page, 'pick-filter').fill('')
  await at(page, 'pick-multi-btn').click(); await expect(at(page, 'grn-multi-supplier')).toHaveValue(s1.id)
  await go(page, '/#/procurement/receipts'); await page.reload(); await page.getByTestId('grn-new').click(); await at(page, 'pick-without-btn').click(); await at(page, 'grn-supplier').selectOption(s1.id); await card(page, 'suppliers', s1); await both(page, `${who}-11-receipt-without-order`)
})

test('returns: orders only of the supplier, invoices only of the customer; the details show on returns and delivery notes', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/#/procurement/returns'); await page.getByTestId('prn-new').click(); await expect(at(page, 'pick-list')).toHaveCount(0); await at(page, 'pick-party').selectOption(s1.id); await expect(at(page, `pick-${r1.docNo}`)).toBeVisible(); await expect(at(page, `pick-${r2.docNo}`)).toHaveCount(0); await both(page, '12-purchase-return')
  await at(page, 'pick-without-btn').click(); await at(page, 'ret-party').selectOption(s1.id); await card(page, 'suppliers', s1); await both(page, '13-purchase-return-direct')
  const inv = await post(page, '/sales-invoices', { customerId: c2.id, wh: DXB, deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })
  await go(page, '/#/sales/returns'); await page.reload(); await page.getByTestId('srn-new').click(); await expect(at(page, 'pick-none')).toContainText('Choose the customer'); await at(page, 'pick-party').selectOption(c2.id); await expect(at(page, 'pick-list').locator('tbody tr')).toHaveCount(1); await expect(at(page, `pick-${inv.docNo}`)).toBeVisible(); await both(page, '14-sales-return')
  await at(page, 'pick-without-btn').click(); await at(page, 'ret-party').selectOption(c1.id); await card(page, 'customers', c1)
  await go(page, '/#/sales/delivery-notes'); await page.reload(); await page.getByTestId('dn-list-new').click(); await at(page, 'dn-customer').selectOption(c1.id); await card(page, 'customers', c1); await both(page, '15-delivery-note')
})
