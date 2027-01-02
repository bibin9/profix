import { test, expect, type Page } from '@playwright/test'
import { addItem as typeItem } from './add-item'

/** UAT 11 Dec: a sales order's footer shows at most three steps; the others sit under More, still on the page */
async function stepInView(page: Page, id: string) {
  const b = page.getByTestId(id)
  await expect(b).toHaveCount(1)
  if (!(await b.isVisible())) await page.getByTestId('foot-more').click()
  await expect(b).toBeVisible()
  return b
}

/* 10 Dec: every document can start without its source, from the supplier's or customer's own screen with the party
   filled in, and a document made from another can be changed (items added, changed, removed) before anything happens
   to it. Supplier screen: purchase order, goods receipt, bill, payment, purchase return. Customer screen: enquiry,
   quotation, sales order, delivery note, invoice, receipt, sales return. Only what the role may use is offered.
   A new sales order copies a quotation; a confirmed sales order or purchase order is changed until goods move; a bill
   from a purchase order bills part, at another price, leaves a line off and adds an item. Runs last; it makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const addItem = async (page: Page, sku: string, qty?: number, amount?: number) => {
  await typeItem(drawer(page), sku)
  if (qty !== undefined) await drawer(page).getByTestId(`qty-${sku}`).last().fill(String(qty))
  if (amount !== undefined) await drawer(page).getByTestId(`amt-${sku}`).last().fill(String(amount))
}
const api = async <T,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const fresh = async (page: Page, hash: string, branch?: string) => {
  await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if (branch) await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: branch })
}
/** The party's own screen: the list, its panel, then its profile. */
const profileOf = async (page: Page, type: 'customers' | 'suppliers', name: RegExp) => {
  await page.goto(`/#/masters/${type}`)
  await page.getByRole('row', { name }).first().click()
  await expect(drawer(page).getByTestId('profile')).toBeVisible()
}
const SUP = ['start-po', 'start-grn', 'start-bill', 'start-pay', 'start-prn']
const CUS = ['start-enquiry', 'start-quote', 'start-so', 'start-dn', 'start-invoice', 'start-receipt', 'start-srn']
const offered = async (page: Page, all: string[]) => {
  const box = drawer(page).getByTestId('party-start')
  const on: string[] = []
  if (!await box.count()) return on
  // while money is owed, Receipt reads Receive payment and Payment reads Pay supplier (25 Dec: one button for each step)
  const owed: Record<string, string> = { 'start-receipt': 'profile-receive', 'start-pay': 'profile-pay' }
  for (const t of all) if (await box.getByTestId(t).or(box.getByTestId(owed[t] ?? t)).count()) on.push(t)
  return on
}

test.describe.configure({ mode: 'serial' })

test('roles: each sees only the documents it may raise from the supplier and customer screens', async ({ page }) => {
  const expectFor: Record<string, { sup: string[] | null; cus: string[] | null }> = {
    layla: { sup: SUP, cus: CUS },
    arjun: { sup: ['start-po', 'start-bill', 'start-pay'], cus: ['start-receipt', 'start-srn'] },
    // the warehouse role has no supplier or customer list: it starts from the Goods Receipts and Sales Orders pages
    yousuf: { sup: null, cus: null },
    aisha: { sup: null, cus: ['start-enquiry', 'start-quote', 'start-so', 'start-invoice'] },
  }
  for (const [who, e] of Object.entries(expectFor)) {
    await signIn(page, who)
    if (e.sup) {
      await profileOf(page, 'suppliers', /Northgate Switchgear/)
      expect(await offered(page, SUP), `${who} on a supplier`).toEqual(e.sup)
      await shot(page, `ps-01-${who}-supplier-screen`)
    }
    if (e.cus) {
      await profileOf(page, 'customers', /Desert Rose Interiors/)
      expect(await offered(page, CUS), `${who} on a customer`).toEqual(e.cus)
      await shot(page, `ps-02-${who}-customer-screen`)
    }
  }
  // warehouse: receive without a PO, and deliver without an order, from their own pages
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/receipts')
  // review 11 Dec, batch 6: one New button; receiving without a PO is the first choice inside it
  await expect(page.getByTestId('grn-direct')).toHaveCount(0)
  await page.getByTestId('grn-new').click()
  await expect(page.getByTestId('pick-without-btn')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/#/sales/orders')
  await expect(page.getByTestId('dn-new')).toBeVisible()
  await shot(page, 'ps-02-yousuf-deliver-without-order')
})

test('owner: goods received without a PO from the supplier screen, supplier filled in; the GRN page offers it inside New goods receipt', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/receipts')
  await expect(page.getByTestId('grn-direct')).toHaveCount(0)
  await page.getByTestId('grn-new').click()
  await expect(page.getByTestId('pick-without-btn')).toBeVisible()
  await expect(page.getByTestId('pick-or')).toContainText('optional')
  await shot(page, 'ps-03-grn-page-and-picker')
  await profileOf(page, 'suppliers', /Northgate Switchgear/)
  await drawer(page).getByTestId('start-grn').click()
  await expect(drawer(page)).toContainText('New goods receipt without a purchase order')
  await expect(drawer(page).getByTestId('grn-supplier')).toHaveValue('s3')
  await drawer(page).getByTestId('grn-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-06', 4, 12)
  await shot(page, 'ps-04-grn-from-supplier-screen')
  await page.getByTestId('grn-save').click()
  await expect(toast(page)).toContainText(/Goods received into .*\(GRN-/)
})

test('owner: delivery note without a sales order from the customer screen, invoiced later from the order behind it', async ({ page }) => {
  await signIn(page, 'layla')
  // stock of its own to send, whatever earlier tests left free in the store
  await api(page, 'POST', '/goods-receipts', { supplierId: 's3', wh: 'WH-DXB-MAIN', deliveryNote: 'E2E-DN-STOCK', lines: [{ sku: 'FLD-50', qty: '5', unitCost: '30' }] })
  await profileOf(page, 'customers', /Desert Rose Interiors/)
  await drawer(page).getByTestId('start-dn').click()
  await expect(drawer(page)).toContainText('New delivery note without a sales order')
  await expect(drawer(page).getByTestId('dn-customer')).toHaveValue('c2')
  await drawer(page).getByTestId('dn-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'FLD-50', 2, 60)
  await shot(page, 'ps-05-delivery-note-without-order')
  await page.getByTestId('dn-save').click()
  await expect(toast(page)).toContainText(/Delivery note DN-\S+ posted: the goods left .*Invoice them from order SO-/)
  // the order behind it opens with the next step: its invoice
  await expect(drawer(page).getByTestId('so-invoice')).toBeVisible()
  await shot(page, 'ps-06-delivery-note-order-ready-to-invoice')
})

test('sales: a new sales order copies a quotation, every line editable; then the confirmed order is changed before delivery', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await api<{ id: string; docNo: string }>(page, 'POST', '/quotations', { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 6, unitPrice: '39' }, { sku: 'LED-18', qty: 2, unitPrice: '50' }] })
  await fresh(page, '/#/sales/orders', 'Dubai')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await expect(page.getByTestId('so-copy-quote')).toHaveCount(0) // owner 28 Dec: only once the customer is chosen
  await page.getByTestId('so-customer').selectOption('c1')
  await expect(page.getByTestId('so-copy-quote')).toBeVisible()
  await shot(page, 'ps-07-new-order-copy-from-quotation')
  await page.getByTestId('so-copy-quote-pick').selectOption(q.id)
  await expect(page.getByTestId('so-from-quote')).toContainText(q.docNo)
  await drawer(page).getByTestId('qty-LED-12').fill('5')
  await drawer(page).getByRole('row', { name: /LED-18/ }).getByRole('button', { name: /Remove/ }).click()
  await addItem(page, 'LED-06', 3, 15)
  await shot(page, 'ps-08-order-from-quotation-edited')
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(new RegExp(`${q.docNo} accepted. Sales order SO-\\S+ saved as a draft with the quoted lines, as you changed them`))
  await page.getByTestId('so-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\S+ confirmed/)
  const qd = await api<{ lines: { sku: string; qty: string }[] }>(page, 'GET', `/quotations/${q.id}`)
  expect(qd.lines.map(l => [l.sku, Number(l.qty)])).toEqual([['LED-12', 6], ['LED-18', 2]])
  // the confirmed order: Change order, add an item, change a quantity
  await stepInView(page, 'so-amend')
  await drawer(page).getByTestId('so-amend').click()
  await expect(drawer(page).getByTestId('so-amend-note')).toBeVisible()
  await drawer(page).getByTestId('qty-LED-06').fill('1')
  await addItem(page, 'LED-18', 1, 50)
  await shot(page, 'ps-09-change-confirmed-order')
  await page.getByTestId('so-amend-save').click()
  await expect(toast(page)).toContainText(/Sales order SO-\S+ changed and confirmed again/)
  const qs = await api<{ salesOrderId: string }>(page, 'GET', `/quotations/${q.id}`)
  const so = await api<{ lines: { sku: string; qty: string; reserved: string }[] }>(page, 'GET', `/sales-orders/${qs.salesOrderId}`)
  expect(so.lines.map(l => [l.sku, Number(l.qty)])).toEqual([['LED-12', 5], ['LED-06', 1], ['LED-18', 1]])
  await shot(page, 'ps-10-changed-order')
})

test('purchase: change an issued order before goods arrive; bill it in part at the supplier price, a line left off and an item added', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await api<{ id: string; docNo: string }>(page, 'POST', '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), lines: [{ sku: 'CBL-25', qty: '10', unitPrice: '20' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`)
  await fresh(page, '/#/procurement/orders')
  await page.getByRole('cell', { name: po.docNo, exact: true }).click()
  await drawer(page).getByTestId('po-amend').click()
  await expect(drawer(page).getByTestId('po-amend-note')).toBeVisible()
  await addItem(page, 'CBL-40', 5, 30)
  await shot(page, 'ps-11-change-issued-po')
  await page.getByTestId('po-amend-save').click()
  // the usual check that the stock is not already covered still applies to a changed order
  const covered = page.getByTestId('buy-confirm-issue')
  if (await covered.isVisible({ timeout: 2000 }).catch(() => false)) await covered.click()
  await expect(toast(page)).toContainText(`Purchase order ${po.docNo} changed and issued again.`)
  const after = await api<{ status: string; lines: { sku: string; qty: string }[] }>(page, 'GET', `/purchase-orders/${po.id}`)
  expect(after.status).toBe('open')
  expect(after.lines.map(l => [l.sku, Number(l.qty)])).toEqual([['CBL-25', 10], ['CBL-40', 5]])
  // goods arrive: BRD v1.3, BR-98 lets the order be changed after receipt, within rules, so Change order stays (it goes once
  // everything is received and billed: e2e-server/…-po-status-edit-after-receipt.spec.ts)
  await api(page, 'POST', `/purchase-orders/${po.id}/receive`, { date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()) })
  await fresh(page, '/#/procurement/orders')
  await page.getByRole('cell', { name: po.docNo, exact: true }).click()
  await expect(drawer(page).getByTestId('po-amend')).toBeVisible()
  // the bill: 6 of 10 at 21, CBL-40 left off, DB-12W added
  await profileOf(page, 'suppliers', /Northgate Switchgear/)
  await drawer(page).getByTestId('start-bill').click()
  await drawer(page).getByTestId('bill-po').selectOption(po.id)
  await expect(drawer(page).getByTestId('bill-po-lines')).toBeVisible()
  await drawer(page).getByTestId('bill-po-qty-CBL-25').fill('6')
  await drawer(page).getByTestId('bill-po-price-CBL-25').fill('21')
  await drawer(page).getByTestId('bill-po-remove-CBL-40').click()
  await addItem(page, 'DB-12W', 2, 18)
  await drawer(page).getByTestId('bill-ref').fill('NG-INV-1010')
  await shot(page, 'ps-12-bill-from-po-edited')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill BILL-\S+ recorded/)
  const billed = await api<{ lines: { sku: string; billed: string; toBill: string }[] }>(page, 'GET', `/purchase-orders/${po.id}`)
  expect(billed.lines.map(l => [l.sku, Number(l.billed), Number(l.toBill)])).toEqual([['CBL-25', 6, 4], ['CBL-40', 0, 5]])
})

test('finance: pay a supplier with no open bill in advance, and receive from a customer with nothing due, from their screens', async ({ page }) => {
  // a supplier with no bill and a customer with nothing due, made here: in the full run, other tests bill and invoice the
  // sample parties first (combined regression, 10 Dec)
  const tag = Date.now().toString(36).slice(-5).toUpperCase()
  await signIn(page, 'layla')
  const sup = await api<{ id: string }>(page, 'POST', '/suppliers', { name: `Advance Supplier ${tag}`, city: 'Dubai', creditDays: 30 })
  const cus = await api<{ id: string }>(page, 'POST', '/customers', { name: `Advance Customer ${tag}`, city: 'Dubai', country: 'AE' })
  await signIn(page, 'arjun')
  await fresh(page, '/#/masters/suppliers')
  await profileOf(page, 'suppliers', new RegExp(`Advance Supplier ${tag}`))
  await drawer(page).locator('[data-testid="start-pay"], [data-testid="profile-pay"]').click()
  await expect(drawer(page).getByTestId('pay-supplier')).toHaveValue(sup.id)
  await drawer(page).getByTestId('pay-amount').fill('750')
  // no open bill: On account is chosen (31 Dec)
  await expect(drawer(page).getByTestId('pay-on-account')).toHaveAttribute('aria-checked', 'true')
  await shot(page, 'ps-13-supplier-advance-no-bill')
  // the bank may go overdrawn on this payment: the screen then asks for a tick first (pay-overdraft-ok)
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await page.getByTestId('pay-save').click()
  await expect(toast(page)).toContainText(/Supplier payment PAY-\S+ recorded on account/)
  await profileOf(page, 'customers', new RegExp(`Advance Customer ${tag}`))
  await drawer(page).locator('[data-testid="start-receipt"], [data-testid="profile-receive"]').click()
  await expect(drawer(page).getByTestId('rcpt-customer')).toHaveValue(cus.id)
  await expect(drawer(page).getByTestId('rcpt-nothing-due')).toContainText('kept on the customer\'s account')
  await drawer(page).getByTestId('rcpt-amount').fill('420')
  await shot(page, 'ps-14-customer-receipt-nothing-due')
  await page.getByTestId('rcpt-save').click()
  await expect(toast(page)).toContainText(/Receipt RCT-\S+ recorded on account/)
})
