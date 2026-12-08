import { test, expect, type Page } from '@playwright/test'

/* The functionality list's pending items, moved onto the server one by one. Every check reads back from the API. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  // a fresh session for each role (the cookie of the last one is dropped)
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const errToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).toHaveClass(/err/) }
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
interface PL { id: string; name: string; prices: Record<string, string> }

test('price lists: Sales makes a list from Contractor, sets one price (never below cost), puts a customer on it, and their invoice starts from that price', async ({ page }) => {
  // a fresh customer, so the run does not depend on others
  await signIn(page, 'layla')
  const cust = `QA Hotel Fitout ${Date.now() % 100000}`
  const c = await (await page.request.post('/api/customers', { data: { name: cust, phone: '+971 4 555 0101', city: 'Dubai', creditDays: 45, creditLimit: '0' } })).json() as { id: string }
  // the sales role keeps price lists
  await signIn(page, 'aisha')
  await page.goto('/#/sales/price-lists')
  await expect(page.getByTestId('pl-grid')).toContainText('Contractor')
  await expect(page.getByTestId('pl-grid')).toContainText('Wholesale')
  const listName = `Hotel projects ${Date.now() % 1000}`
  await page.getByTestId('pl-new').click()
  await page.getByTestId('pl-name').fill(listName)
  await page.locator('.modal select').selectOption({ label: 'Contractor' })
  await page.getByTestId('pl-pct').fill('-3')
  await shot(page, '400-price-list-new')
  await page.getByTestId('pl-create').click()
  await okToast(page, new RegExp(`Price list ${listName} created with \\d+ prices`))
  const lists = await apiGet<PL[]>(page, '/price-lists')
  const pl = lists.find(l => l.name === listName)!, con = lists.find(l => l.name === 'Contractor')!
  expect(Number(pl.prices['LED-12'])).toBe(Math.round(Number(con.prices['LED-12']) * 97) / 100)
  // a price under cost is refused and the list keeps its price
  const cell = page.getByTestId(`pl-${listName}-LED-12`)
  await cell.fill('1')
  await cell.press('Enter')
  await errToast(page, /below the cost of LED-12/)
  expect((await apiGet<PL[]>(page, '/price-lists')).find(l => l.id === pl.id)!.prices['LED-12']).toBe(pl.prices['LED-12'])
  // a proper price is saved on the server
  const want = (Number(pl.prices['LED-12']) - 0.5).toFixed(2)
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible()
  // the price grid searches and sorts like every other grid (8 Dec): find LED-12, then sort by the new list's price
  await page.getByTestId('pl-grid').getByTestId('dt-search').fill('LED-12')
  await expect(page.getByTestId('pl-grid').locator('tbody tr')).toHaveCount(1)
  await page.getByTestId(`pl-${listName}-LED-12`).fill(want)
  await page.getByTestId(`pl-${listName}-LED-12`).press('Enter')
  await okToast(page, 'LED-12 price updated')
  await expect.poll(async () => (await apiGet<PL[]>(page, '/price-lists')).find(l => l.id === pl.id)!.prices['LED-12']).toBe(want)
  // the customer buys on the new list (found with the search above the customers table)
  await page.getByTestId('pl-customers').getByTestId('dt-search').fill(cust)
  await expect(page.getByTestId('pl-customers').locator('tbody tr')).toHaveCount(1)
  await shot(page, '406-price-lists-search')
  await page.getByTestId(`pl-assign-${c.id}`).selectOption({ label: listName })
  await okToast(page, `${cust} now buys on ${listName}`)
  await expect.poll(async () => (await apiGet<{ priceListId: string | null }>(page, `/customers/${c.id}`)).priceListId).toBe(pl.id)
  await page.getByTestId(`pl-${listName}-LED-12`).scrollIntoViewIfNeeded()
  await shot(page, '401-price-list-customer-on-list')
  // a new invoice for that customer starts from the list price
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: cust })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await shot(page, '402-invoice-from-price-list')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\S+ raised/)
  const inv = (await apiGet<{ id: string; customerName: string }[]>(page, '/sales-invoices')).find(i => i.customerName === cust)!
  const full = await apiGet<{ lines: { sku: string; unitPrice: string }[] }>(page, `/sales-invoices/${inv.id}`)
  expect(Number(full.lines[0]!.unitPrice)).toBe(Number(want))
  await closeAll(page)
})

test('price lists: the storekeeper sees prices but cannot change them; HR does not see the screen', async ({ page }) => {
  await signIn(page, 'yousuf')
  const r = await page.request.get('/api/price-lists')
  if (r.status() === 200) {
    await page.goto('/#/sales/price-lists')
    await expect(page.getByTestId('pl-new')).toHaveCount(0)
    await expect(page.locator('[data-testid^="pl-assign-"]')).toHaveCount(0)
  } else expect(r.status()).toBe(403)
  expect((await page.request.post('/api/price-lists', { data: { name: 'Store list' } })).status()).toBe(403)
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/price-lists')).status()).toBe(403)
})

test('payment terms: Finance makes 30/70 terms (a wrong split is refused), a customer gets them, the Owner\'s invoice follows them and shows two instalments', async ({ page }) => {
  await signIn(page, 'layla')
  const cust = `QA Villa Contracting ${Date.now() % 100000}`
  const c = await (await page.request.post('/api/customers', { data: { name: cust, phone: '+971 6 555 0202', city: 'Sharjah', creditDays: 30, creditLimit: '0' } })).json() as { id: string }
  await signIn(page, 'arjun')
  await page.goto('/#/finance/payment-terms')
  const tname = `Villa 30 / 70 ${Date.now() % 1000}`
  await page.getByTestId('pt-new').click()
  await page.getByTestId('pt-name').fill(tname)
  await page.getByLabel('Instalment 1').fill('Mobilisation')
  await page.getByTestId('pt-pct-0').fill('30'); await page.getByTestId('pt-days-0').fill('0')
  await page.getByLabel('Instalment 2').fill('Handover')
  await page.getByTestId('pt-pct-1').fill('60'); await page.getByTestId('pt-days-1').fill('60')
  await page.getByTestId('pt-save').click()
  await errToast(page, 'add up to 90%')
  await page.getByTestId('pt-pct-1').fill('70')
  await shot(page, '403-payment-terms-new')
  await page.getByTestId('pt-save').click()
  await okToast(page, 'Payment terms saved')
  await expect(page.getByTestId('pt-form')).toHaveCount(0)
  const terms = await apiGet<{ id: string; name: string; lines: { label: string; pct: string; days: number }[] }[]>(page, '/payment-terms')
  const t = terms.find(x => x.name === tname)!
  expect(t.lines).toEqual([{ label: 'Mobilisation', pct: '30', days: 0 }, { label: 'Handover', pct: '70', days: 60 }])
  await expect(page.getByTestId('pt-list')).toContainText(tname)
  // the customer gets the terms by default
  const box = page.getByTestId('pt-assign')
  await box.locator('select').first().selectOption('customer')
  await page.getByTestId('pt-party').selectOption({ label: cust })
  await page.getByTestId('pt-party-terms').selectOption({ label: tname })
  await page.getByTestId('pt-assign-save').click()
  await okToast(page, 'Their new invoices or bills follow these terms')
  await expect.poll(async () => (await apiGet<{ paymentTermsId: string | null }>(page, `/customers/${c.id}`)).paymentTermsId).toBe(t.id)
  // the Owner raises a credit invoice: it follows the terms, due on the last instalment
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: cust })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\S+ raised/)
  const inv = (await apiGet<{ id: string; docNo: string; customerName: string }[]>(page, '/sales-invoices')).find(i => i.customerName === cust)!
  const full = await apiGet<{ termsId: string; date: string; dueDate: string; total: string }>(page, `/sales-invoices/${inv.id}`)
  expect(full.termsId).toBe(t.id)
  expect(String(full.dueDate).slice(0, 10)).toBe(addDays(String(full.date).slice(0, 10), 60))
  await closeAll(page)
  // Finance sees the two instalments to collect
  await signIn(page, 'arjun')
  await page.goto('/#/finance/payment-terms')
  const due = page.getByTestId('pt-due')
  await expect(due.getByRole('row', { name: new RegExp(`${inv.docNo}.*1 of 2: Mobilisation`) })).toBeVisible()
  await expect(due.getByRole('row', { name: new RegExp(`${inv.docNo}.*2 of 2: Handover`) })).toBeVisible()
  await due.getByRole('row', { name: new RegExp(`${inv.docNo}.*1 of 2`) }).getByText('1 of 2: Mobilisation').click()
  const sch = page.getByTestId('pt-schedule')
  await expect(sch).toContainText(tname)
  const total = Number(full.total)
  await expect(sch.getByRole('row', { name: /Mobilisation/ })).toContainText((Math.round(total * 30) / 100).toFixed(2))
  await shot(page, '404-payment-terms-instalments')
  // nothing paid yet: Finance can still move it to other terms, and the due date follows
  await page.getByTestId('pt-doc-terms').selectOption({ label: 'Net 30' })
  await page.getByTestId('pt-doc-apply').click()
  await okToast(page, 'Terms applied')
  await expect.poll(async () => String((await apiGet<{ dueDate: string }>(page, `/sales-invoices/${inv.id}`)).dueDate).slice(0, 10)).toBe(addDays(String(full.date).slice(0, 10), 30))
})

test('payment terms: Sales can read the terms page but sees no button to make or give terms; a supplier on 50/50 gets it on a new bill', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/finance/payment-terms')
  if (await page.getByTestId('pt-list').count()) {
    await expect(page.getByTestId('pt-new')).toHaveCount(0)
    await expect(page.getByTestId('pt-assign')).toHaveCount(0)
  }
  expect((await page.request.post('/api/payment-terms', { data: { name: 'Sales try', lines: [{ label: 'All', pct: '100', days: 0 }] } })).status()).toBe(403)
  // Finance gives a supplier 50/50 terms; their next bill follows them
  await signIn(page, 'arjun')
  const sup = (await apiGet<{ rows: { id: string; name: string; vatTreatment: string; currency: string; active: boolean }[] }>(page, '/suppliers?active=all&limit=200')).rows.find(s => s.vatTreatment === 'standard' && s.currency === 'AED' && s.active)!
  await page.goto('/#/finance/payment-terms')
  await page.getByTestId('pt-assign').locator('select').first().selectOption('supplier')
  await page.getByTestId('pt-party').selectOption({ label: sup.name })
  await page.getByTestId('pt-party-terms').selectOption({ label: 'Supplier 50 / 50' })
  await page.getByTestId('pt-assign-save').click()
  await okToast(page, 'Their new invoices or bills follow these terms')
  const b = await (await page.request.post('/api/purchase-bills', { data: { supplierId: sup.id, supplierInvoiceNo: `PT-E2E-${Date.now() % 100000}`, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '7.50' }] } })).json() as { id: string; docNo: string }
  const row = (await apiGet<{ id: string; termsId: string; date: string; dueDate: string }[]>(page, '/purchase-bills')).find(x => x.id === b.id)!
  expect(row.termsId).toBe('pt-supplier5050')
  expect(String(row.dueDate).slice(0, 10)).toBe(addDays(String(row.date).slice(0, 10), 60))
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible()
  await expect(page.getByTestId('pt-due').getByRole('row', { name: new RegExp(`${b.docNo}.*1 of 2: First half`) })).toBeVisible()
  await shot(page, '405-payment-terms-supplier-bill')
  // put the supplier back on credit days so other runs start clean
  await page.request.put(`/api/suppliers/${sup.id}/payment-terms`, { data: { termsId: null } })
})

test('other suppliers\' charges on a supplier bill: Finance bills a received order and, in the same popup, adds the forwarder\'s freight and the clearing agent\'s customs; each is its own supplier\'s bill and the goods carry the cost', async ({ page }) => {
  await signIn(page, 'layla')
  // two UAE-registered suppliers other than the main one (an overseas one would be reverse charged)
  const sups = (await apiGet<{ rows: { id: string; name: string; vatTreatment?: string }[] }>(page, '/suppliers')).rows
  const [fwd, agent] = sups.filter(s => s.id !== 's3' && s.vatTreatment !== 'overseas')
  const po = await (await page.request.post('/api/purchase-orders', { data: { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '20' }] } })).json() as { id: string; docNo: string }
  expect((await page.request.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} })).status()).toBe(200)
  expect((await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: {} })).status()).toBe(200)
  const tag = String(Date.now() % 100000)
  // Finance records the main supplier's bill and the two charges in one popup
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  const opt = await page.getByTestId('bill-po').locator('option', { hasText: po.docNo }).getAttribute('value')
  await page.getByTestId('bill-po').selectOption(opt!)
  await page.getByTestId('bill-ref').fill(`CC-${tag}`)
  await page.getByTestId('bill-charge-add').click()
  await page.getByTestId('bill-charge-sup-0').selectOption({ label: fwd!.name })
  await page.getByTestId('bill-charge-ref-0').fill(`FRT-${tag}`)
  await page.getByTestId('bill-charge-type-0').selectOption('Freight')
  await page.getByTestId('bill-charge-amt-0').fill('150')
  await page.getByTestId('bill-charge-add').click()
  await page.getByTestId('bill-charge-sup-1').selectOption({ label: agent!.name })
  await page.getByTestId('bill-charge-ref-1').fill(`CUS-${tag}`)
  await page.getByTestId('bill-charge-type-1').selectOption('Customs duty')
  await page.getByTestId('bill-charge-tax-1').selectOption('OS')
  await page.getByTestId('bill-charge-amt-1').fill('50')
  // a third line started but not finished is named before anything is sent
  await page.getByTestId('bill-charge-add').click()
  await page.getByTestId('bill-charge-amt-2').fill('10')
  await page.getByTestId('bill-save').click()
  await errToast(page, 'Fill in each charge from another supplier')
  await page.getByTestId('bill-charge-remove-2').click()
  await expect(page.getByTestId('bill-charges-total')).toContainText('200.00')
  await shot(page, '407-bill-with-other-suppliers-charges')
  await page.getByTestId('bill-save').click()
  await okToast(page, /Bill BILL-\S+ recorded\. Other suppliers' charges: BILL-\S+ .+ \(Freight\) AED 157\.50, BILL-\S+ .+ \(Customs duty\) AED 50\.00/)
  // read back: three bills, each owed to its own supplier; the 200 is added to the goods (200 + 200 = 400 landed)
  const bills = await apiGet<{ id: string; supplierId: string; supplierInvoiceNo: string; total: string; landedFor: string | null }[]>(page, '/purchase-bills')
  const main = bills.find(b => b.supplierInvoiceNo === `CC-${tag}`)!
  expect(main.supplierId).toBe('s3'); expect(main.total).toBe('210.00')
  const frt = bills.find(b => b.supplierInvoiceNo === `FRT-${tag}`)!, cus = bills.find(b => b.supplierInvoiceNo === `CUS-${tag}`)!
  expect([frt.supplierId, frt.total, frt.landedFor]).toEqual([fwd!.id, '157.50', main.id])
  expect([cus.supplierId, cus.total, cus.landedFor]).toEqual([agent!.id, '50.00', main.id])
  const detail = await apiGet<{ lines: { sku: string; charges: string; landed: string }[] }>(page, `/purchase-bills/${main.id}/landed-cost`)
  expect(detail.lines.map(l => [l.sku, l.charges, l.landed])).toEqual([['MCB-32', '200.00', '400.00']])
  // the main bill shows its charges; each charge bill points back to it and is paid on its own
  await closeAll(page)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(`CC-${tag}`) }).first().click()
  await expect(page.getByTestId('bill-landed-charges')).toContainText(fwd!.name)
  await expect(page.getByTestId('bill-landed-charges')).toContainText(agent!.name)
  await shot(page, '408-bill-shows-other-suppliers-charges')
  await page.getByTestId('bill-landed-charges').getByRole('button').first().click()
  await expect(page.getByTestId('bill-landed-for')).toContainText('added to their cost')
  await expect(page.getByTestId('bill-pay')).toBeVisible()
  await shot(page, '409-charge-bill-own-supplier-payable')
  // a bill with no charges is unchanged: the charge section stays empty until asked for
  await closeAll(page)
  await page.keyboard.press('F9')
  await expect(page.getByTestId('bill-charges-total')).toHaveCount(0)
})
