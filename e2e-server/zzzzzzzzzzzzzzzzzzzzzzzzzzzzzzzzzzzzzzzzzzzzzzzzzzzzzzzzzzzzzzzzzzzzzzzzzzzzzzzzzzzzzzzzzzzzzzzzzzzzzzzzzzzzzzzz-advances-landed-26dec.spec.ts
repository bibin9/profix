import { test, expect, type Page } from '@playwright/test'

/* Client, 26 Dec, three points: (1) the customer statement shows an applied advance once; (2) "multi PO to single GRN: landed
   cost column is missing", and the same on a receipt without an order and on landed costs added later; (3) an advance is set
   off by itself on its own order's invoice, and one received on account is tagged on the sales invoice. By role and branch:
   Warehouse (Sharjah), Sales (Dubai, Abu Dhabi), Finance, Owner. Screenshots go to SHOTS_DIR when it is set. */
test.use({ viewport: { width: 1440, height: 1000 } })
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, at?: string) => { if (!SHOTS) return; if (at) await page.getByTestId(at).first().scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // Save keeps a draft here, as people see it
}
const go = async (page: Page, url: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) { const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value)); await b.selectOption(v.includes('all') ? 'all' : v.includes('BR-DXB') ? 'BR-DXB' : v[0]!) }
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const toast = (page: Page) => page.locator('.toast').last()
const get = async <T = Row>(page: Page, path: string) => (await (await page.request.get(`/api${path}`)).json()) as T
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const tag = `${Date.now() % 1000000}`
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const submit = async (page: Page) => {
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  await expect(toast(page)).toContainText('posted from draft')
}
const po = async (page: Page, wh: string, lines: object[]) => { const o = await post(page, '/purchase-orders', { supplierId: 's3', wh, lines }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
let nth = 0 // a supplier's invoice number is entered once
const charge = async (page: Page, i: number, name: string, amount: string, supplier = 's1') => {
  await page.getByTestId('landed-add').click()
  await page.getByTestId(`landed-label-${i}`).selectOption(name)
  await page.getByTestId(`landed-supplier-${i}`).selectOption(supplier)
  await page.getByTestId(`landed-amt-${i}`).fill(amount)
  await expect(page.getByTestId('landed-note')).toContainText('invoice number')
  await page.getByTestId(`landed-inv-${i}`).fill(`${name.slice(0, 3).toUpperCase()}-${tag}-${++nth}`)
}

test('Warehouse, Sharjah: two orders on one receipt, with the landed cost column, charges, draft, edit and Submit', async ({ page }) => {
  await signIn(page, 'arjun')
  const a = await po(page, 'WH-SHJ', [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }]), b = await po(page, 'WH-SHJ', [{ sku: 'LED-12', qty: 50, unitPrice: '10' }])
  await signIn(page, 'yousuf')
  await go(page, '/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption('s3')
  await page.getByTestId(`grn-multi-pick-${a.docNo}`).check()
  await page.getByTestId(`grn-multi-pick-${b.docNo}`).check()
  // the column is there before any charge, at nothing
  await expect(page.getByTestId('grn-multi-lines')).toContainText('Landed cost')
  await expect(page.getByTestId(`grn-multi-landed-${a.docNo}-1`)).toContainText('0.00')
  await page.getByTestId(`grn-multi-qty-${b.docNo}-1`).fill('30') // part of the order
  await charge(page, 0, 'Freight', '60')
  await charge(page, 1, 'Customs duty', '20', 's2')
  // 300, 200 and 300 of goods take 30, 20 and 30 of the 80
  await expect(page.getByTestId(`grn-multi-landed-${a.docNo}-1`)).toContainText('30.00')
  await expect(page.getByTestId(`grn-multi-landed-${a.docNo}-2`)).toContainText('20.00')
  await expect(page.getByTestId(`grn-multi-landed-${b.docNo}-1`)).toContainText('30.00')
  await expect(page.getByTestId(`grn-multi-after-${a.docNo}-1`)).toContainText('33.00')
  await expect(page.getByTestId('grn-multi-with-landed')).toContainText('880.00')
  await shot(page, '01-warehouse-several-orders-landed-cost-column', `grn-multi-landed-${a.docNo}-1`)
  await shot(page, '02-warehouse-several-orders-charges', 'landed-note')
  await page.getByTestId('grn-multi-save').click()
  await expect(page.getByTestId('pdraft-landed')).toContainText('Freight')
  await expect(page.getByTestId('pdraft-landed')).toContainText('Customs duty')
  await shot(page, '03-draft-shows-the-charges', 'pdraft-landed')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('landed-amt-0')).toHaveValue('60')
  await page.getByTestId('landed-amt-0').fill('140')
  await expect(page.getByTestId(`grn-multi-landed-${a.docNo}-1`)).toContainText('60.00')
  await page.getByTestId('grn-multi-save').click()
  await submit(page)
  // the receipt itself shows what each line took; nothing more is asked for
  await expect(page.getByTestId('grn-landed-0')).toBeVisible()
  await expect(page.getByTestId('grn-landed-list')).toContainText('140.00')
  await expect(page.getByTestId('grn-landed-cost')).toHaveCount(0)
  // the strip agrees with the badge: not billed yet
  await expect(page.getByTestId('grn-status')).toContainText('Not billed')
  await expect(page.getByTestId('grn-steps')).not.toContainText('Billed')
  await shot(page, '04-posted-receipt-landed-cost', 'grn-lines')
  await signIn(page, 'arjun')
  const vs = (await get<Row[]>(page, '/landed-costs')).filter(v => v.poNo.includes(a.docNo))
  expect(vs.map(v => v.total).sort()).toEqual(['140.00', '20.00'])
  for (const v of vs) expect(v.poNo).toContain(b.docNo)
  // Finance finds it on Landed Costs with both orders named
  await go(page, '/#/procurement/landed-costs')
  await expect(page.getByRole('row', { name: new RegExp(vs[0]!.docNo) })).toContainText(b.docNo)
  await page.getByRole('row', { name: new RegExp(vs[0]!.docNo) }).locator('td').first().click()
  await expect(page.getByTestId('lcv-added-total')).toBeVisible()
  await shot(page, '05-finance-landed-cost-of-two-orders')
})

test('Owner, Dubai: a receipt without an order takes charges, a non-stock item carries none; charges added later, once', async ({ page }) => {
  await signIn(page, 'layla')
  const ns = `BOX-${tag}`
  await post(page, '/items', { sku: ns, name: 'Packing box', uom: 'PCS', kind: 'nonstock', salePrice: '5' })
  const form = async () => {
    await go(page, '/#/procurement/receipts')
    await page.getByTestId('grn-new').click()
    await page.getByTestId('pick-without-btn').click()
    await page.getByTestId('grn-supplier').selectOption('s3')
    await page.getByTestId('grn-wh').selectOption('WH-DXB-MAIN')
    await page.getByTestId('line-add-item').selectOption('MCB-32')
    await page.getByTestId('qty-MCB-32').fill('10'); await page.getByTestId('amt-MCB-32').fill('30')
  }
  await form()
  await page.getByTestId('line-add-item').selectOption(ns)
  await page.getByTestId(`qty-${ns}`).fill('5'); await page.getByTestId(`amt-${ns}`).fill('2')
  await charge(page, 0, 'Freight', '50')
  await expect(page.getByTestId('landed-preview-MCB-32')).toContainText('50.00')
  await expect(page.getByTestId(`landed-preview-${ns}`)).toHaveCount(0)
  await shot(page, '06-owner-receipt-without-order-charges', 'landed-preview')
  await page.getByTestId('grn-save').click()
  await expect(page.getByTestId('pdraft-landed')).toContainText('50.00')
  await submit(page)
  await expect(page.getByTestId('grn-landed-0')).toContainText('50.00')
  await expect(page.getByTestId('grn-after-0')).toContainText('35.00')
  await expect(page.getByTestId('grn-landed-1')).toContainText('0.00')
  await shot(page, '07-owner-receipt-without-order-posted', 'grn-lines')
  // received with none: the button to add them is there, and gone once done
  await form()
  await page.getByTestId('grn-save').click()
  await submit(page)
  await page.getByTestId('grn-landed-cost').click()
  await expect(page.getByTestId('lcv-goods-supplier')).not.toHaveValue('')
  await page.getByTestId('lcv-supplier').selectOption('s1')
  await page.getByTestId('lcv-ref').fill(`LATE-${tag}`)
  await page.getByTestId('lcv-amt-0').fill('25')
  await shot(page, '08-owner-landed-cost-added-later')
  await page.getByTestId('lcv-save').click()
  await submit(page)
  await expect(page.getByTestId('lcv-added-MCB-32')).toContainText('25.00')
  await shot(page, '09-owner-landed-cost-later-posted')
  await go(page, '/#/procurement/receipts')
  await page.locator('tbody tr').first().locator('td').first().click()
  await expect(page.getByTestId('grn-landed-0')).toContainText('25.00')
  await expect(page.getByTestId('grn-landed-cost')).toHaveCount(0)
})

let cust: Row, onAcc: Row, ofOrder: Row, so: Row
test('Sales, Dubai: an advance on account is tagged on a new sales invoice; too much stops Save; Submit sets it off', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'LED-12', qty: 300, unitCost: '10' }] })
  cust = await post(page, '/customers', { name: `Al Noor Contracting ${tag}`, creditDays: 30, creditLimit: '0', contact: 'Rana', email: 'ap@qa.example' })
  onAcc = await post(page, '/customer-advances', { partyId: cust.id, amount: '100', bankAccount: '1110', branchId: 'BR-DXB' })
  await signIn(page, 'aisha')
  await go(page, '/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption(cust.id)
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('line-add-item').selectOption('LED-12')
  await page.getByTestId('qty-LED-12').fill('2'); await page.getByTestId('amt-LED-12').fill('110')
  // on account: nothing is taken until it is tagged
  await expect(page.getByTestId(`adv-row-${onAcc.docNo}`)).toContainText('On account')
  await expect(page.getByTestId('adv-used')).toContainText('0.00')
  await page.getByTestId(`adv-use-${onAcc.docNo}`).fill('150')
  await expect(page.getByTestId('adv-gap')).toContainText('has only')
  await expect(page.getByTestId('inv-save')).toBeDisabled()
  await shot(page, '10-sales-more-than-the-advance-stops-save', 'adv-gap')
  await page.getByTestId(`adv-use-${onAcc.docNo}`).fill('60')
  await expect(page.getByTestId('adv-left-to-pay')).toContainText('171.00')
  await shot(page, '11-sales-advance-tagged-on-invoice', 'adv-left-to-pay')
  await page.getByTestId('inv-save').click()
  await expect(page.getByTestId('pdraft-advances')).toContainText('60.00')
  await shot(page, '12-sales-draft-shows-the-advance', 'pdraft-advances')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId(`adv-use-${onAcc.docNo}`)).toHaveValue('60')
  await page.getByTestId('inv-save').click()
  await submit(page)
  const inv = (await get<Row[]>(page, `/sales-invoices?customerId=${cust.id}`))[0]!
  expect([inv.total, inv.paid]).toEqual(['231.00', '60.00'])
  await shot(page, '13-sales-invoice-posted-balance-less-advance')
})

test('Owner and Sales: the order\'s own advance goes by itself, the one on account when tagged; deliver and invoice together too', async ({ page }) => {
  test.setTimeout(60_000)
  await signIn(page, 'layla')
  so = await post(page, '/sales-orders', { customerId: cust.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '100' }] })
  await post(page, `/sales-orders/${so.id}/confirm`)
  ofOrder = await post(page, '/customer-advances', { partyId: cust.id, amount: '300', bankAccount: '1110', branchId: 'BR-DXB', orderId: so.id })
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] })
  // Sales: Create invoice from the order; the draft says what goes off it and what else is held
  await signIn(page, 'aisha')
  await go(page, '/#/sales/orders')
  await page.getByText(so.docNo, { exact: true }).first().click()
  await page.getByTestId('so-invoice').click()
  await expect(page.getByTestId('pdraft-advances')).toContainText(ofOrder.docNo)
  await expect(page.getByTestId('pdraft-advances')).toContainText('300.00')
  await expect(page.getByTestId('pdraft-adv-spare')).toContainText(onAcc.docNo)
  await shot(page, '14-sales-order-invoice-draft-advance-automatic', 'pdraft-advances')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId(`adv-auto-${ofOrder.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`adv-use-${ofOrder.docNo}`)).toHaveValue('300')
  await page.getByTestId(`adv-use-${onAcc.docNo}`).fill('40')
  await expect(page.getByTestId('adv-left-to-pay')).toContainText('80.00') // 420 less 300 and 40
  await shot(page, '15-sales-order-invoice-both-advances', 'adv-left-to-pay')
  await page.getByTestId('so-inv-edit-post').click()
  await submit(page)
  let mine = await get<Row[]>(page, `/sales-invoices?customerId=${cust.id}`)
  expect(mine.map(i => i.paid).sort()).toEqual(['340.00', '60.00'])
  // Owner: the rest is delivered and invoiced together, with a new advance for the order; 0 keeps it for later
  await signIn(page, 'layla')
  const more = await post(page, '/customer-advances', { partyId: cust.id, amount: '200', bankAccount: '1110', branchId: 'BR-DXB', orderId: so.id })
  await go(page, '/#/sales/orders')
  await page.getByText(so.docNo, { exact: true }).first().click()
  await page.getByTestId('so-deliver').click()
  await expect(page.getByTestId(`adv-use-${more.docNo}`)).toHaveValue('200')
  await page.getByTestId('review-qty-LED-12').fill('1') // 105 to pay: only that much is taken
  await expect(page.getByTestId(`adv-use-${more.docNo}`)).toHaveValue('105')
  await shot(page, '16-owner-deliver-and-invoice-advance', 'adv-left-to-pay')
  await page.getByTestId(`adv-use-${more.docNo}`).fill('0')
  await expect(page.getByTestId('adv-left-to-pay')).toContainText('105.00')
  await page.getByTestId(`adv-use-${more.docNo}`).fill('50')
  await page.getByTestId('review-post').click()
  await expect(page.getByTestId('pdraft-advances')).toContainText('50.00')
  await submit(page)
  mine = await get<Row[]>(page, `/sales-invoices?customerId=${cust.id}`)
  expect(mine.map(i => i.paid).sort()).toEqual(['340.00', '50.00', '60.00'])
})

test('Finance: several orders on one invoice, each order\'s own advance; a customer with none sees no Advances', async ({ page }) => {
  await signIn(page, 'layla')
  const c2 = await post(page, '/customers', { name: `Two Orders ${tag}`, creditDays: 30, creditLimit: '0', contact: 'Rana', email: 'ap2@qa.example' })
  const mk = async (qty: number) => { const o = await post(page, '/sales-orders', { customerId: c2.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty, unitPrice: '100' }] }); await post(page, `/sales-orders/${o.id}/confirm`); await post(page, `/sales-orders/${o.id}/deliver`); return o }
  const o1 = await mk(2), o2 = await mk(3)
  await signIn(page, 'arjun')
  await go(page, '/#/sales/orders')
  const open = async () => { await page.getByTestId('so-multi-invoice').click(); await page.getByTestId('so-multi-customer').selectOption(c2.id); await page.getByTestId('so-multi-pick-all').check(); await expect(page.getByTestId('so-multi-value')).toContainText('525.00') }
  await open()
  await page.waitForTimeout(500)
  await expect(page.getByTestId('adv-pick')).toHaveCount(0)
  const d1 = await post(page, '/customer-advances', { partyId: c2.id, amount: '80', bankAccount: '1110', branchId: 'BR-DXB', orderId: o1.id }), d2 = await post(page, '/customer-advances', { partyId: c2.id, amount: '70', bankAccount: '1110', branchId: 'BR-DXB', orderId: o2.id })
  await go(page, '/#/sales/orders')
  await open()
  await expect(page.getByTestId(`adv-use-${d1.docNo}`)).toHaveValue('80')
  await expect(page.getByTestId(`adv-use-${d2.docNo}`)).toHaveValue('70')
  await expect(page.getByTestId('adv-left-to-pay')).toContainText('375.00')
  await shot(page, '17-finance-several-orders-advances', 'adv-left-to-pay')
  await page.getByTestId('so-multi-save').click()
  await submit(page)
  expect((await get<Row[]>(page, `/sales-invoices?customerId=${c2.id}`)).map(i => i.paid)).toEqual(['150.00'])
})

test('Finance: the statement counts each advance once, on the screen and on paper', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Customer Company A ${tag}`, creditDays: 30, creditLimit: '0', contact: 'Rana', email: 'ap3@qa.example' })
  const a = await post(page, '/customer-advances', { partyId: c.id, amount: '100', bankAccount: '1110', branchId: 'BR-DXB' })
  await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', date: today(), deliver: true, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '110' }], advances: [{ id: a.id, amount: '100' }] })
  await signIn(page, 'arjun')
  await go(page, '/#/finance/statements')
  await page.getByTestId(`soa-pick-${c.id}`).click()
  await expect(page.getByTestId('soa-closing')).toContainText('131.00')
  await expect(page.locator('tbody').last()).toContainText('already counted when the advance was received')
  // the Balance column is still on the screen beside the longer line
  const table = page.locator('.table-wrap').last()
  expect(await table.evaluate(e => e.scrollWidth - e.clientWidth), 'nothing to scroll sideways for').toBeLessThan(4)
  await shot(page, '18-finance-statement-advance-once')
  const [paper] = await Promise.all([page.context().waitForEvent('page', { timeout: 8000 }).catch(() => null), page.getByTestId('soa-print').click()])
  const at = paper ?? page
  await at.waitForTimeout(1500)
  if (SHOTS) await at.screenshot({ path: `${SHOTS}/19-statement-on-paper.png`, fullPage: true })
  const words = (await Promise.all(at.frames().map(f => f.locator('body').innerText().catch(() => '')))).join('\n')
  expect(words).toContain('131.00'); expect(words).toContain('231.00'); expect(words).not.toContain('331.00')
  expect(words).not.toMatch(/Other entries/i)
})

test('Arabic and a phone: the landed cost column and the advances read well', async ({ page }) => {
  await signIn(page, 'layla')
  const a = await po(page, 'WH-SHJ', [{ sku: 'MCB-32', qty: 1, unitPrice: '30' }]), b = await po(page, 'WH-SHJ', [{ sku: 'LED-12', qty: 1, unitPrice: '10' }])
  await page.setViewportSize({ width: 390, height: 844 })
  await go(page, '/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption('s3')
  await page.getByTestId(`grn-multi-pick-${a.docNo}`).check()
  await page.getByTestId(`grn-multi-pick-${b.docNo}`).check()
  await charge(page, 0, 'Freight', '8')
  await expect(page.getByTestId(`grn-multi-landed-${a.docNo}-1`)).toContainText('6.00')
  // the charge is a card on a phone, with nothing to slide to (client, 26 Dec: landed costs as cards on phones); on a wider screen it stays one line tall
  const chargeRow = page.getByTestId('landed-row-0'), size = page.viewportSize()!
  expect(await page.getByTestId('landed-lines').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  expect(await chargeRow.evaluate(e => getComputedStyle(e).display)).toBe('grid')
  for (const width of [820, 1440]) { await page.setViewportSize({ width, height: 900 }); await expect.poll(async () => (await chargeRow.boundingBox())!.height, { message: `${width}` }).toBeLessThan(130) }
  await page.setViewportSize(size)
  await shot(page, '20-phone-landed-cost', `grn-multi-landed-${a.docNo}-1`)
  await shot(page, '21-phone-charges', 'landed-note')
})
