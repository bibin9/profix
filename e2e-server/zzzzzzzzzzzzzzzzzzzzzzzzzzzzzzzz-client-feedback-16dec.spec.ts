import { test, expect, type Page } from '@playwright/test'

/* Client feedback 16 Dec (international purchase test). The customer LPO number on the sales order; Collect deposit on the
   sales order (VAT optional) and Pay advance on the purchase order, each a popup over the order; the supplier invoice number
   first on the bill; every saved document's next-step buttons at the top (Record supplier bill no longer in the middle of
   the order); item, customer and supplier profiles at the full window width. As Owner, Finance, Sales and the Sharjah
   storekeeper, at Dubai and Sharjah, on a laptop and a phone. Makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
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
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
/** A saved record's panel, opened by its address (as Open in new window does), over the screen it belongs to. */
const openPanel = async (page: Page, spec: object, hash: string) => {
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}${hash}`)
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await expect(drawer(page)).toBeVisible()
}
const next = (page: Page) => drawer(page).getByTestId('drawer-next')

let so: { id: string; docNo: string }
let po: { id: string; docNo: string }
let poRec: { id: string; docNo: string }

test('sales: the new sales order has a Customer LPO no. box; it is kept and shown on the order', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /New sales order/i }).first().click()
  const lpo = drawer(page).getByTestId('so-lpo')
  await expect(lpo).toBeVisible()
  await expect(lpo).toHaveAttribute('placeholder', 'Optional')
  await shot(page, '01-so-new-lpo-field')
  // the order itself is made through the API (the line editor is tested elsewhere); the LPO is read back on the panel
  so = await api(page, 'POST', '/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', customerRef: 'LPO-55120', lines: [{ sku: 'LED-12', qty: '20', unitPrice: '100' }] })
  await api(page, 'POST', `/sales-orders/${so.id}/confirm`)
  await openPanel(page, { kind: 'so', id: so.id }, '#/sales/orders')
  await expect(drawer(page).getByTestId('so-lpo-view')).toHaveText('LPO-55120')
  // sales cannot take money: no Collect deposit for them
  await expect(drawer(page).getByTestId('so-deposit')).toHaveCount(0)
  await shot(page, '02-so-view-lpo-sales-no-deposit')
  // Edit order opens with the LPO filled, and it can be corrected
  await drawer(page).getByTestId('so-amend').click()
  await expect(drawer(page).getByTestId('so-lpo')).toHaveValue('LPO-55120')
  await drawer(page).getByTestId('so-lpo').fill('LPO-55120-A')
  await drawer(page).getByTestId('so-amend-save').click()
  await expect(toast(page)).toContainText(/changed/i)
  await expect(drawer(page).getByTestId('so-lpo-view')).toHaveText('LPO-55120-A')
})

test('finance: Collect deposit is at the top of the sales order; a popup with VAT optional; listed on the order', async ({ page }) => {
  await signIn(page, 'arjun')
  await openPanel(page, { kind: 'so', id: so.id }, '#/sales/orders')
  const btn = next(page).getByTestId('so-deposit')
  await expect(btn).toBeVisible()
  // the next steps are above the lines, not in the footer
  const nb = await next(page).boundingBox(), lines = await drawer(page).getByTestId('so-lines').boundingBox()
  expect(nb!.y).toBeLessThan(lines!.y)
  await expect(drawer(page).locator('footer.drawer-foot').getByTestId('so-deposit')).toHaveCount(0)
  await shot(page, '03-so-next-steps-at-top')
  await btn.click()
  const pop = drawer(page)
  await expect(pop).toContainText(`Collect deposit on ${so.docNo}`)
  // the order underneath stays in view
  await expect(page.locator('[data-under] .drawer')).toHaveCount(1)
  await expect(pop.getByTestId('order-adv-save')).toBeDisabled()
  await pop.getByTestId('order-adv-amount').fill('1050')
  await pop.getByTestId('order-adv-vat').check()
  await expect(pop.getByTestId('order-adv-vat-amt')).toContainText('50.00')
  await pop.getByTestId('order-adv-ref').fill('TT 4410')
  await shot(page, '04-so-deposit-popup-with-vat')
  await pop.getByTestId('order-adv-save').click()
  await expect(toast(page)).toContainText(/Deposit CADV-.* received .*VAT AED 50\.00 included/)
  await expect(drawer(page)).toContainText(so.docNo)
  const row = drawer(page).getByTestId('so-advances')
  await expect(row).toContainText('1,050.00'); await expect(row).toContainText('50.00')
  await shot(page, '05-so-deposit-listed')
  // the ledger: Dr bank, Cr customer advances, and the VAT due now
  const adv = (await api<Row[]>(page, 'GET', '/customer-advances')).find(a => a.orderId === so.id)!
  expect(adv.vat).toBe('50.00')
  // a second deposit without VAT is still offered (part payments)
  await expect(next(page).getByTestId('so-deposit')).toBeVisible()
})

test('finance: Pay advance on the purchase order; capped at the order value; the storekeeper sees no Pay advance', async ({ page }) => {
  await signIn(page, 'arjun')
  po = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', date: today(), lines: [{ sku: 'LED-06', qty: '10', unitPrice: '14' }] }) // 147.00 with VAT
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`)
  await openPanel(page, { kind: 'po', id: po.id }, '#/procurement/orders')
  await expect(next(page).getByTestId('po-pay-advance')).toBeVisible()
  // Finance does not receive goods: only the steps for their role are offered
  await expect(drawer(page).getByTestId('po-receive')).toHaveCount(0)
  await shot(page, '06-po-next-steps-at-top')
  await next(page).getByTestId('po-pay-advance').click()
  const pop = drawer(page)
  await pop.getByTestId('order-adv-amount').fill('147.01')
  await expect(pop.getByTestId('order-adv-why')).toContainText('more than the order is worth')
  await expect(pop.getByTestId('order-adv-save')).toBeDisabled()
  await shot(page, '07-po-advance-over-order-refused')
  await pop.getByTestId('order-adv-amount').fill('50')
  await pop.getByTestId('order-adv-note').fill('30% advance on import order')
  await pop.getByTestId('order-adv-save').click()
  await expect(toast(page)).toContainText(/Advance SADV-.* paid/)
  await expect(drawer(page).getByTestId('po-advances')).toContainText('50.00')
  await shot(page, '08-po-advance-listed')
  // the storekeeper receives goods from the top, and is not offered Pay advance
  await signIn(page, 'yousuf')
  await openPanel(page, { kind: 'po', id: po.id }, '#/procurement/orders')
  await expect(next(page).getByTestId('po-receive')).toBeVisible()
  await expect(drawer(page).getByTestId('po-pay-advance')).toHaveCount(0)
  await shot(page, '09-po-storekeeper-receive-no-advance')
})

test('Record supplier bill sits at the top of the order once goods are received, and goes once billed', async ({ page }) => {
  await signIn(page, 'layla')
  poRec = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'TUB-T8', qty: '6', unitPrice: '11' }] })
  await api(page, 'POST', `/purchase-orders/${poRec.id}/confirm`)
  await openPanel(page, { kind: 'po', id: poRec.id }, '#/procurement/orders')
  await expect(drawer(page).getByTestId('po-bill')).toHaveCount(0) // nothing received yet
  await next(page).getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  const bill = next(page).getByTestId('po-bill')
  await expect(bill).toBeVisible()
  await expect(drawer(page).getByTestId('po-unbilled-note')).toContainText('from the top of this order')
  await shot(page, '10-po-record-supplier-bill-at-top')
  await bill.click()
  // the supplier invoice number is the first field on the bill
  const first = drawer(page).locator('.form-grid .field').first()
  await expect(first).toContainText('Supplier invoice no.')
  await shot(page, '11-bill-supplier-invoice-first')
  await drawer(page).getByTestId('bill-ref').fill(`INV-${Date.now()}`)
  await drawer(page).getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .* recorded/)
  await openPanel(page, { kind: 'po', id: poRec.id }, '#/procurement/orders')
  await expect(drawer(page).getByTestId('po-bill')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-pay-advance')).toHaveCount(0) // fully billed: no advance either
  await shot(page, '12-po-billed-no-bill-button')
})

test('item, customer and supplier profiles open at the full window width', async ({ page }) => {
  await signIn(page, 'layla')
  const vw = page.viewportSize()!.width
  for (const [spec, hash, name] of [[{ kind: 'item', sku: 'LED-12' }, '#/inventory/items', 'item'], [{ kind: 'party', type: 'customers', id: 'c2' }, '#/sales/customers', 'customer'], [{ kind: 'party', type: 'suppliers', id: 's2' }, '#/procurement/suppliers', 'supplier'],
    [{ kind: 'profile', of: { type: 'customers', id: 'c2' } }, '#/sales/customers', 'customer-profile'], [{ kind: 'profile', of: { type: 'items', id: 'LED-12' } }, '#/inventory/items', 'item-profile']] as const) {
    await openPanel(page, spec, hash)
    const box = await drawer(page).boundingBox()
    expect(Math.round(box!.width), name).toBe(vw)
    await shot(page, `13-full-width-${name}`)
  }
})

test('phone: the next-step buttons wrap at the top of the order, More opens under them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await openPanel(page, { kind: 'so', id: so.id }, '#/sales/orders')
  await expect(next(page)).toBeVisible()
  const nb = await next(page).boundingBox()
  expect(nb!.y + nb!.height).toBeLessThan(560) // under the order's own details, which stand here since 26 Dec, and still on the first screen
  await shot(page, '14-phone-so-next-steps-top')
  await openPanel(page, { kind: 'po', id: po.id }, '#/procurement/orders')
  await expect(next(page).getByTestId('po-pay-advance')).toBeVisible()
  await shot(page, '15-phone-po-next-steps-top')
})

test('a USD order: the dollar amount shows under the AED amount on the order, receipt, bill and payment lines, and on the printed order', async ({ page }) => {
  await signIn(page, 'layla')
  const s2 = await api(page, 'GET', '/suppliers/s2'), allow = await page.request.put('/api/suppliers/s2', { data: { ...s2, allowedCurrencies: ['USD'] } }); expect(allow.ok(), await allow.text()).toBeTruthy()
  // 10 × USD 4.00 at 3.6725 = AED 14.69 a unit, AED 146.90 a line
  const usd = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), fx: { currency: 'USD', rate: '3.6725', pricesIn: 'currency' }, lines: [{ sku: 'LED-06', qty: '10', unitPrice: '4' }] })
  await api(page, 'POST', `/purchase-orders/${usd.id}/confirm`)
  await openPanel(page, { kind: 'po', id: usd.id }, '#/procurement/orders')
  await expect(drawer(page).getByTestId('po-fx-cost-LED-06')).toHaveText('USD 4.00')
  await expect(drawer(page).getByTestId('po-fx-value-LED-06')).toHaveText('USD 40.00')
  await shot(page, '16-usd-po-lines')
  // the printed order: each line's amounts in USD too
  await page.evaluate(() => document.querySelectorAll('[data-testid=print-frame]').forEach(f => f.remove()))
  await drawer(page).getByTestId('po-print').click()
  const frame = page.getByTestId('print-frame').last()
  await expect(frame).toHaveCount(1)
  const html = await frame.evaluate(f => (f as HTMLIFrameElement).contentDocument?.documentElement.outerHTML ?? '')
  expect(html).toContain('data-print="fx">USD 4.00')
  expect(html).toContain('data-print="fx">USD 40.00')
  // receive: the receipt lines show USD under AED
  await next(page).getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  const grn = (await api<Row[]>(page, 'GET', '/goods-receipts')).find(g => g.poId === usd.id || (g.orders ?? []).some((o: Row) => o.id === usd.id))!
  await openPanel(page, { kind: 'grn', id: grn.id }, '#/procurement/receipts')
  await expect(drawer(page).getByTestId('grn-fx-cost-LED-06')).toHaveText('USD 4.00')
  await expect(drawer(page).getByTestId('grn-fx-value-LED-06')).toHaveText('USD 40.00')
  await shot(page, '17-usd-grn-lines')
  // the bill from the order: USD under each line amount while entering, then on the saved bill
  await openPanel(page, { kind: 'po', id: usd.id }, '#/procurement/orders')
  await next(page).getByTestId('po-bill').click()
  await expect(drawer(page).getByTestId('bill-po-fx-LED-06')).toHaveText('USD 40.00')
  await shot(page, '18-usd-bill-form-lines')
  await drawer(page).getByTestId('bill-ref').fill(`US-${Date.now()}`)
  await drawer(page).getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .* recorded/)
  const bill = (await api<Row[]>(page, 'GET', '/purchase-bills')).filter(b => b.supplierId === 's2' && b.currency === 'USD').sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0]
  await openPanel(page, { kind: 'bill', id: bill.id }, '#/finance/bills')
  await expect(drawer(page).getByTestId('bill-lines').locator('[data-testid^=bill-fx-price-]').first()).toHaveText('USD 4.00')
  await expect(drawer(page).getByTestId('bill-lines-fx-total')).toHaveText('USD 42.00')
  await shot(page, '19-usd-bill-lines')
  // paid in dollars from the bill: the payment shows USD beside AED, and the bill it paid in USD
  await drawer(page).getByTestId('fx-amount').fill('42')
  await drawer(page).getByTestId('fx-rate').fill('3.6725')
  await drawer(page).getByTestId('fx-settle').click()
  await expect(toast(page)).toContainText('USD 42.00')
  const pay = drawer(page).locator('[data-testid^=fx-pay-]').first()
  const payNo = (await pay.locator('b').first().innerText()).trim()
  const sp = (await api<Row[]>(page, 'GET', '/supplier-payments')).find(x => x.docNo === payNo)!
  await openPanel(page, { kind: 'payment', id: sp.id }, '#/finance/bills')
  await expect(drawer(page).getByTestId('pay-fx-amount')).toContainText('USD 42.00 at 3.6725')
  await expect(drawer(page).getByTestId(`pay-fx-alloc-${bill.docNo}`)).toHaveText('USD 42.00')
  await shot(page, '20-usd-payment')
})

test('ledger entries and system information are one closed section at the bottom of every saved document, opened when needed', async ({ page }) => {
  await signIn(page, 'arjun')
  const grn = (await api<Row[]>(page, 'GET', '/goods-receipts'))[0]
  const bill = (await api<Row[]>(page, 'GET', '/purchase-bills'))[0]
  const pay = (await api<Row[]>(page, 'GET', '/supplier-payments'))[0]
  const inv = (await api<Row[]>(page, 'GET', '/sales-invoices'))[0]
  const docs: [object, string, string, boolean, boolean?][] = [
    [{ kind: 'so', id: so.id }, '#/sales/orders', 'sales-order', true], [{ kind: 'po', id: po.id }, '#/procurement/orders', 'purchase-order', true],
    [{ kind: 'grn', id: grn.id }, '#/procurement/receipts', 'goods-receipt', true] /* 17 Dec: with its system information */, [{ kind: 'bill', id: bill.id }, '#/finance/bills', 'bill', true],
    [{ kind: 'payment', id: pay.id }, '#/finance/bills', 'payment', true], ...(inv ? [[{ kind: 'invoice', id: inv.id }, '#/sales/invoices', 'invoice', true] as [object, string, string, boolean]] /* 17 Dec: with its ledger entries (Finance) */ : [])]
  for (const [spec, hash, name, ledger, system = true] of docs) {
    await openPanel(page, spec, hash)
    const box = drawer(page).getByTestId('record-details')
    await expect(box, name).toHaveCount(1)
    await expect(box, name).not.toHaveAttribute('open')
    await expect(box.getByTestId('record-details-toggle'), name).toContainText(ledger && system ? 'Ledger entries and system information' : ledger ? 'Ledger entries' : 'System information')
    if (system) await expect(box.getByTestId('history'), name).toBeHidden()
    if (name === 'sales-order') await shot(page, '26-so-details-closed')
    await box.getByTestId('record-details-toggle').click()
    await expect(box, name).toHaveAttribute('open')
    if (ledger) await expect(box.getByRole('heading', { name: /Finance posting/ }).first(), name).toBeVisible()
    if (system) await expect(box.getByTestId('history'), name).toBeVisible()
    await box.getByTestId('record-details-toggle').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await shot(page, `27-${name}-details-open`)
  }
})

test('full-width screens keep the top menu bar in view and usable; every other record opens at the full width too', async ({ page }) => {
  await signIn(page, 'layla')
  const vw = page.viewportSize()!.width
  const tp = await api(page, 'POST', '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'LED-06', qty: '3', unitPrice: '12' }] })
  await openPanel(page, { kind: 'po', id: tp.id }, '#/procurement/orders')
  const nb = (await page.locator('.topnav').boundingBox())!, db = (await drawer(page).boundingBox())!
  expect(db.y).toBeGreaterThanOrEqual(nb.y + nb.height - 1)
  expect(Math.round(db.width)).toBe(vw)
  await page.locator('.topnav').getByRole('button', { name: /Masters/ }).first().click()
  await expect(page.locator('.topnav [aria-expanded="true"]').first()).toBeVisible()
  await shot(page, '29-topbar-menu-over-panel')
  await page.locator('.tn-menu').getByRole('button', { name: /^Items/ }).first().click()
  await expect(page).toHaveURL(/inventory/)
  await expect(page.locator('.drawer')).toHaveCount(0)
  // masters and other records (here a ledger account) open at the full width under the bar
  for (const [spec, hash, name] of [[{ kind: 'account', code: '1110' }, '#/finance/accounts', 'account']] as const) {
    await openPanel(page, spec, hash)
    expect(Math.round((await drawer(page).boundingBox())!.width), name).toBe(vw)
    await expect(page.locator('.topnav')).toBeVisible()
    await shot(page, `30-full-width-${name}`)
  }
})
