import { test, expect, type Page } from '@playwright/test'

/* Phase 3 (16 Dec): one return over several invoices of a customer, or several purchase orders of a supplier. The user
   picks what comes back on each document in one panel and saves once; one credit note is issued per invoice (or one
   return with its debit note per order), all posted together and linked to each other. Documents of another branch
   are greyed with the reason. A service line is credited only. The way in shows only when two or more documents can
   take a return and the role may post it. Runs last; it makes its own party records. */

const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<any> }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const fresh = async (page: Page, hash = '/#/') => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const profileOf = async (page: Page, type: 'customers' | 'suppliers', name: string) => {
  await fresh(page, `/#/masters/${type}`)
  await page.getByRole('row', { name: new RegExp(name) }).first().click()
  await page.getByTestId('party-profile').click()
  await expect(drawer(page).getByTestId('profile')).toBeVisible()
}
const stockAt = async (page: Page, sku: string, wh: string) => {
  const st = await get(page, '/stock') as { sku: string; wh: string; onHand: string }[]
  return st.filter(r => r.sku === sku && r.wh === wh).reduce((t, r) => t + Number(r.onHand), 0)
}

const CUST = 'Return Check Trading LLC', SUP = 'Return Check Supplies LLC', ONE = 'Return Check Single LLC'
const SVC = `SRV-RC${Date.now() % 100000}`
let cust: Row, sup: Row, one: Row
let i1: Row, i2: Row, iDxb: Row
let p1: Row, p2: Row, pDxb: Row, bill1: Row

test('setup (owner): a customer with invoices delivered in two branches, a supplier with orders received and one billed', async ({ page }) => {
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: CUST, phone: '+971 6 555 0181', city: 'Sharjah', creditDays: 30, creditLimit: '0' })
  one = await post(page, '/customers', { name: ONE, phone: '+971 6 555 0183', city: 'Sharjah', creditDays: 30, creditLimit: '0' })
  sup = await post(page, '/suppliers', { name: SUP, phone: '+971 6 555 0182', city: 'Sharjah', creditDays: 30 })
  await post(page, '/items', { sku: SVC, name: 'Installation visit', uom: 'PCS', kind: 'service', salePrice: '150' })
  const inv = (c: string, wh: string, lines: { sku: string; qty: number; price: string }[]) =>
    post(page, '/sales-invoices', { customerId: c, wh, date: today(), deliver: true, lines: lines.map(l => ({ sku: l.sku, qty: String(l.qty), unitPrice: l.price })) })
  i1 = await inv(cust.id, 'WH-SHJ', [{ sku: 'SWT-1G', qty: 5, price: '12' }, { sku: SVC, qty: 2, price: '150' }])
  i2 = await inv(cust.id, 'WH-SHJ', [{ sku: 'SKT-13A', qty: 4, price: '16' }])
  iDxb = await inv(cust.id, 'WH-DXB-MAIN', [{ sku: 'LED-12', qty: 2, price: '38' }])
  await inv(one.id, 'WH-SHJ', [{ sku: 'SWT-1G', qty: 1, price: '12' }])
  const po = async (wh: string, lines: { sku: string; qty: number; price: string }[]) => {
    const o = await post(page, '/purchase-orders', { supplierId: sup.id, wh, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, unitPrice: l.price })) })
    await post(page, `/purchase-orders/${o.id}/confirm`, {})
    await post(page, `/purchase-orders/${o.id}/receive`, { date: today() })
    return o
  }
  p1 = await po('WH-SHJ', [{ sku: 'SWT-1G', qty: 10, price: '11' }])
  p2 = await po('WH-SHJ', [{ sku: 'DB-12W', qty: 2, price: '140' }])
  pDxb = await po('WH-DXB-MAIN', [{ sku: 'LED-12', qty: 3, price: '20' }])
  // p1 is billed for 6 of the 10: a return on it is first taken off what was not billed, then raises a debit note
  bill1 = await post(page, '/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: 'RCS-1', date: today(), poId: p1.id, lines: [{ poLineNo: 1, qty: '6', unitPrice: '11' }] })
})

test('finance: a new sales return offers several invoices; two come back in one step with a credit note each, linked', async ({ page }) => {
  await signIn(page, 'arjun')
  // the customer's own screen offers it
  await profileOf(page, 'customers', CUST)
  await expect(drawer(page).getByTestId('pending-creturn-party')).toBeVisible()
  // the usual way in: Sales returns, New, then the button beside "Return without an invoice"
  await fresh(page, '/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await drawer(page).getByTestId('pick-multi-btn').click()
  await drawer(page).getByTestId('ret-multi-party').selectOption({ label: CUST })
  await drawer(page).getByTestId(`ret-multi-pick-${i1.docNo}`).check()
  // the Dubai invoice cannot go with the Sharjah ones
  await expect(drawer(page).getByTestId(`ret-multi-off-${iDxb.docNo}`)).toContainText('another branch')
  await drawer(page).getByTestId(`ret-multi-pick-${i2.docNo}`).check()
  // nothing is assumed to come back: quantities start empty, and one document alone is not enough
  await expect(drawer(page).getByTestId('ret-multi-save')).toBeDisabled()
  await drawer(page).getByTestId(`ret-multi-qty-${i1.docNo}-1`).fill('2')
  await drawer(page).getByTestId('ret-multi-reason').fill('Damaged on site')
  await expect(drawer(page).getByTestId('ret-multi-need-two')).toBeVisible()
  await expect(drawer(page).getByTestId('ret-multi-save')).toBeDisabled()
  // the service line is credited only (nothing comes back into stock)
  await expect(drawer(page).getByTestId(`ret-multi-credit-only-${i1.docNo}-2`)).toBeVisible()
  await drawer(page).getByTestId(`ret-multi-qty-${i1.docNo}-2`).fill('1')
  // more than can come back is refused on the screen
  await drawer(page).getByTestId(`ret-multi-qty-${i2.docNo}-1`).fill('9')
  await expect(drawer(page).getByTestId('ret-multi-over')).toBeVisible()
  await expect(drawer(page).getByTestId('ret-multi-save')).toBeDisabled()
  await drawer(page).getByTestId(`ret-multi-qty-${i2.docNo}-1`).fill('1')
  await expect(drawer(page).getByTestId('ret-multi-net')).toContainText('190.00') // 2 × 12 + 1 × 150 + 1 × 16
  await shot(page, 'rc-01-finance-return-from-two-invoices')
  const swtBefore = await stockAt(page, 'SWT-1G', 'WH-SHJ'), sktBefore = await stockAt(page, 'SKT-13A', 'WH-SHJ')
  await drawer(page).getByTestId('ret-multi-save').click()
  await expect(toast(page)).toContainText('Credit notes')
  // one credit note per invoice, linked, each against its own invoice
  const cns = (await get(page, '/credit-notes') as Row[]).filter(c => c.customerId === cust.id)
  expect(cns.length).toBe(2)
  expect(cns[0].returnGroup).toBeTruthy(); expect(cns[1].returnGroup).toBe(cns[0].returnGroup)
  const on1 = cns.find(c => c.invoiceId === i1.id)!, on2 = cns.find(c => c.invoiceId === i2.id)!
  expect(Number(on1.subtotal)).toBeCloseTo(174, 2); expect(Number(on1.vat)).toBeCloseTo(8.7, 2)
  expect(Number(on2.subtotal)).toBeCloseTo(16, 2)
  // the goods are back in Sharjah; the service is not stock
  expect(await stockAt(page, 'SWT-1G', 'WH-SHJ')).toBe(swtBefore + 2)
  expect(await stockAt(page, 'SKT-13A', 'WH-SHJ')).toBe(sktBefore + 1)
  // each invoice owes less by its own credit note
  const a1 = await get(page, `/sales-invoices/${i1.id}`), a2 = await get(page, `/sales-invoices/${i2.id}`)
  expect(Number(a1.outstanding)).toBeCloseTo(Number(i1.total) - Number(on1.total), 2)
  expect(Number(a2.outstanding)).toBeCloseTo(Number(i2.total) - Number(on2.total), 2)
  // the credit note opened shows the other one, which opens from there
  await expect(drawer(page).getByTestId('returned-together')).toBeVisible()
  await shot(page, 'rc-02-finance-credit-note-returned-together')
  const other = (await drawer(page).getByTestId('returned-together').locator('button').first().textContent())!.trim()
  expect([on1.docNo, on2.docNo]).toContain(other)
  await drawer(page).getByTestId('returned-together').locator('button').first().click()
  await expect(drawer(page).getByTestId('returned-together')).toBeVisible()
})

test('server: one return over invoices of two customers, of two branches, one invoice only, or too much is refused', async ({ page }) => {
  await signIn(page, 'arjun')
  const many = (data: object) => page.request.post('/api/credit-notes/many', { data })
  const ln = [{ lineNo: 1, qty: '1', returnQty: '1' }]
  let r = await many({ customerId: cust.id, date: today(), reason: 'Check', invoices: [{ invoiceId: i1.id, lines: ln }] })
  expect(r.status()).toBe(400); expect(await r.text()).toContain('at least two')
  r = await many({ customerId: cust.id, date: today(), reason: 'Check', invoices: [{ invoiceId: i2.id, lines: ln }, { invoiceId: iDxb.id, lines: ln }] })
  expect(r.status()).toBe(400); expect(await r.text()).toContain('another branch')
  r = await many({ customerId: one.id, date: today(), reason: 'Check', invoices: [{ invoiceId: i1.id, lines: ln }, { invoiceId: i2.id, lines: ln }] })
  expect(r.status()).toBe(400); expect(await r.text()).toContain('another customer')
  r = await many({ customerId: cust.id, date: today(), reason: 'Check', invoices: [{ invoiceId: i1.id, lines: ln }, { invoiceId: i2.id, lines: [{ lineNo: 1, qty: '9', returnQty: '9' }] }] })
  expect(r.status()).toBe(409)
  // nothing of the refused return was posted: still two credit notes for the customer
  expect((await get(page, '/credit-notes') as Row[]).filter(c => c.customerId === cust.id).length).toBe(2)
})

test('warehouse (Sharjah): a new purchase return sends goods back on two orders in one step, a debit note each', async ({ page }) => {
  await signIn(page, 'yousuf')
  await fresh(page, '/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await drawer(page).getByTestId('pick-multi-btn').click()
  await drawer(page).getByTestId('ret-multi-party').selectOption({ label: SUP })
  // the Dubai order is not in this user's branch: it is not offered at all
  await expect(drawer(page).getByTestId(`ret-multi-doc-${pDxb.docNo}`)).toHaveCount(0)
  await drawer(page).getByTestId('ret-multi-pick-all').click()
  await drawer(page).getByTestId(`ret-multi-qty-${p1.docNo}-1`).fill('5') // 4 not billed + 1 billed
  await drawer(page).getByTestId(`ret-multi-qty-${p2.docNo}-1`).fill('1')
  await drawer(page).getByTestId('ret-multi-reason').fill('Wrong rating supplied')
  await shot(page, 'rc-03-warehouse-return-on-two-orders')
  const before = await stockAt(page, 'DB-12W', 'WH-SHJ')
  await drawer(page).getByTestId('ret-multi-save').click()
  await expect(toast(page)).toContainText('debit notes')
  await expect(drawer(page).getByTestId('returned-together')).toBeVisible()
  await shot(page, 'rc-04-warehouse-return-returned-together')
  expect(await stockAt(page, 'DB-12W', 'WH-SHJ')).toBe(before - 1)
  const rets = (await get(page, '/purchase-returns') as Row[]).filter(r => r.supplierId === sup.id)
  expect(rets.length).toBe(2); expect(rets[1].returnGroup).toBe(rets[0].returnGroup)
  const r1 = rets.find(r => r.poId === p1.id)!, r2 = rets.find(r => r.poId === p2.id)!
  // p1: 4 come off what was not billed (at the order price), 1 raises a debit note at the billed price, set off on the bill
  expect(Number(r1.unbilled)).toBeCloseTo(44, 2)
  expect(Number(r1.applied)).toBeCloseTo(11.55, 2)
  expect(r1.billId).toBe(bill1.id)
  // p2 was not billed: all of it simply comes off its next bill
  expect(Number(r2.unbilled)).toBeCloseTo(140, 2); expect(Number(r2.applied)).toBe(0)
})

test('owner: on a return without an order the note offers the supplier\'s orders; the Dubai order is greyed', async ({ page }) => {
  await signIn(page, 'layla')
  await fresh(page, '/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await drawer(page).getByTestId('pick-without-btn').click()
  await drawer(page).getByTestId('ret-party').selectOption({ label: SUP })
  await expect(drawer(page).getByTestId('pending-note-preturn')).toBeVisible()
  await drawer(page).getByTestId('pending-preturn').click()
  await drawer(page).getByTestId(`ret-multi-pick-${p1.docNo}`).check()
  await expect(drawer(page).getByTestId(`ret-multi-off-${pDxb.docNo}`)).toContainText('another branch')
  await shot(page, 'rc-05-owner-return-note-other-branch-greyed')
})

test('roles: sales and HR cannot post these returns; one invoice alone shows no note', async ({ page }) => {
  await signIn(page, 'mariam')
  let r = await page.request.post('/api/credit-notes/many', { data: { customerId: cust.id, date: today(), reason: 'x x x', invoices: [] } })
  expect([401, 403]).toContain(r.status())
  r = await page.request.post('/api/purchase-returns/many', { data: { supplierId: sup.id, date: today(), reason: 'x x x', orders: [] } })
  expect([401, 403]).toContain(r.status())
  await signIn(page, 'aisha')
  r = await page.request.post('/api/credit-notes/many', { data: { customerId: cust.id, date: today(), reason: 'x x x', invoices: [] } })
  expect(r.status()).toBe(403)
  await profileOf(page, 'customers', CUST)
  await expect(drawer(page).getByTestId('pending-creturn-party')).toHaveCount(0)
  // the owner: a customer with only one invoice that can take a return gets no note
  await signIn(page, 'layla')
  await profileOf(page, 'customers', ONE)
  await expect(drawer(page).getByTestId('pending-creturn-party')).toHaveCount(0)
  await profileOf(page, 'customers', CUST)
  await expect(drawer(page).getByTestId('pending-creturn-party')).toBeVisible()
  await shot(page, 'rc-06-owner-customer-screen-return-button')
})
