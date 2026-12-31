import { test, expect, type Page } from '@playwright/test'
import { completeTax, throughViewer } from './party-helpers'

/* The screens that only saved in the demo, now on the server (9 Dec). One block per screen, every role that sees it.
   Runs after the other server tests; it makes its own records. */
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
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const noServerRefusal = async (page: Page) => expect(page.locator('.toast', { hasText: 'not connected to the server' })).toHaveCount(0)
const uniq = () => Date.now().toString(36).slice(-5).toUpperCase()

/* ---------------- Landed cost ---------------- */
test.describe('landed cost on the server', () => {
  let grnNo = '', forwarder = '', fwdName = ''
  test('setup (owner, by API): a forwarder, and an order received in Sharjah', async ({ page }) => {
    await signIn(page, 'layla')
    fwdName = `Seabridge Freight ${uniq()}`
    forwarder = (await apiPost<{ id: string }>(page, '/suppliers', { name: fwdName, city: 'Dubai', creditDays: 30 })).id
    const po = (await apiPost<{ id: string }>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 40, unitPrice: '17.50' }, { sku: 'DB-12W', qty: 4, unitPrice: '145' }] })).id
    await apiPost(page, `/purchase-orders/${po}/confirm`, {})
    grnNo = (await apiPost<{ receipt: { docNo: string } }>(page, `/purchase-orders/${po}/receive`, {})).receipt.docNo
    expect(grnNo).toMatch(/^GRN-/)
    expect(forwarder).toBeTruthy()
  })

  test('warehouse (Sharjah): adds freight and duty to the goods receipt; one bill to the forwarder; the voucher shows the spread', async ({ page }) => {
    await signIn(page, 'yousuf')
    await page.goto('/#/procurement/landed-costs')
    await expect(page.getByRole('heading', { name: 'Landed Costs' })).toBeVisible()
    await page.getByTestId('lcv-new').click()
    const rv = await page.getByTestId('lcv-receipt').locator('option', { hasText: grnNo }).getAttribute('value')
    await page.getByTestId('lcv-receipt').selectOption(rv!)
    await expect(page.getByText(`Goods on ${grnNo}`)).toBeVisible()
    await page.getByTestId('lcv-supplier').selectOption({ label: fwdName })
    await page.getByTestId('lcv-ref').fill(`SB-${uniq()}`)
    await page.getByTestId('lcv-amt-0').fill('320')
    await page.getByTestId('lcv-amt-1').fill('160')
    await expect(page.getByTestId('lcv-save')).toContainText('480.00')
    await shot(page, 'srv-lcv-01-form')
    await page.getByTestId('lcv-save').click()
    await okToast(page, /Landed cost LCV-\d{4}-\d{5} added/)
    await noServerRefusal(page)
    await expect(page.getByText(`${grnNo} on`)).toBeVisible()
    await expect(page.getByText('Added to the cost of each item')).toBeVisible()
    // the warehouse role does not see bills, so no link to one it could not open
    await expect(page.getByTestId('lcv-open-bill')).toHaveCount(0)
    await shot(page, 'srv-lcv-02-voucher')
    // the receipt is no longer offered, and the list shows the voucher
    await page.keyboard.press('Escape')
    await page.goto('/#/procurement/landed-costs')
    await expect(page.locator('main')).toContainText(grnNo)
    await shot(page, 'srv-lcv-03-list')
    await page.getByTestId('lcv-new').click()
    await expect(page.getByTestId('lcv-receipt').locator('option', { hasText: grnNo })).toHaveCount(0)
  })

  test('finance: sees the voucher and the forwarder bill (480 + 16 VAT); the Landed Costs screen button is for receiving only', async ({ page }) => {
    await signIn(page, 'arjun')
    const bills = await apiGet<{ supplierId: string; total: string }[]>(page, '/purchase-bills')
    expect(bills.find(b => b.supplierId === forwarder)?.total).toBe('496.00')
    await page.goto('/#/procurement/landed-costs')
    await expect(page.locator('main')).toContainText(grnNo)
    await expect(page.getByTestId('lcv-new')).toHaveCount(0)
    await page.locator('main').getByText(grnNo).first().click()
    await page.getByTestId('lcv-open-bill').click()
    await expect(page.getByText('496.00').first()).toBeVisible()
    await shot(page, 'srv-lcv-04-finance-charges-bill')
  })

  test('sales: no landed costs screen', async ({ page }) => {
    await signIn(page, 'aisha')
    expect((await page.request.get('/api/landed-costs')).status()).toBe(403)
  })
})

/* ---------------- Supplier advance ---------------- */
test.describe('supplier advance on the server', () => {
  let po = '', poNo = '', billNo = ''
  test('setup (owner, by API): a confirmed order with a supplier in Sharjah', async ({ page }) => {
    await signIn(page, 'layla')
    const o = await apiPost<{ id: string; docNo: string }>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 20, unitPrice: '25' }] })
    po = o.id; poNo = o.docNo
    await apiPost(page, `/purchase-orders/${po}/confirm`, {})
    await apiPost(page, `/purchase-orders/${po}/receive`, {}) // the goods came in; finance bills them after paying the advance
  })

  test('finance: pays a 50% recovery advance against the order, then recovers it from the bill', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/procurement/advances')
    await page.getByTestId('adv-new').click()
    await page.getByTestId('adv-supplier').selectOption('s3')
    await page.getByTestId('adv-po').selectOption(po)
    await expect(page.getByTestId('adv-branch')).toHaveCount(0) // the order gives the branch
    await page.getByTestId('adv-amount').fill('200')
    await page.getByTestId('adv-pct').selectOption('50')
    await shot(page, 'srv-sadv-01-form')
    await page.getByTestId('adv-save').click()
    await okToast(page, /Advance SADV-\d{4}-\d{5} paid/)
    await noServerRefusal(page)
    await expect(page.getByTestId('adv-detail')).toContainText(`against ${poNo}`)
    await expect(page.getByTestId('adv-detail')).toContainText('50% of each bill')
    await shot(page, 'srv-sadv-02-paid')
    // an advance on the order is set off by itself when the goods are billed (26 Dec, bill-supplier-advance.spec.ts); here the
    // bill is told to use none of it, and the advance is recovered on this screen
    const adv = (await apiGet<{ id: string; orderNo: string | null }[]>(page, '/supplier-advances')).find(a => a.orderNo === poNo)!
    billNo = (await apiPost<{ docNo: string }>(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `E2E-ADV-${uniq()}`, poId: po, lines: [{ poLineNo: 1, qty: 20 }], advances: [{ id: adv.id, amount: '0' }] })).docNo
    await page.reload()
    await page.getByTestId('adv-list').getByText(poNo).first().click()
    await expect(page.getByTestId(`adv-amt-${billNo}`)).toHaveValue('200')
    await page.getByTestId(`adv-recover-${billNo}`).click()
    await okToast(page, 'Advance recovered')
    await noServerRefusal(page)
    await expect(page.locator('.badge', { hasText: /^Recovered$/ }).first()).toBeVisible()
    await expect(page.getByTestId(`adv-recover-${billNo}`)).toHaveCount(0) // nothing left: the button goes
    await shot(page, 'srv-sadv-03-recovered')
    const bill = (await apiGet<{ docNo: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.docNo === billNo)!
    expect(bill.outstanding).toBe('325.00') // 525 less 200
  })

  test('warehouse (Sharjah): sees the advances on its branch, cannot pay or recover', async ({ page }) => {
    await signIn(page, 'yousuf')
    await page.goto('/#/procurement/advances')
    await expect(page.getByTestId('adv-list')).toContainText(poNo)
    await expect(page.getByTestId('adv-new')).toHaveCount(0)
    await shot(page, 'srv-sadv-04-warehouse-view')
  })
})

/* ---------------- Customer advance ---------------- */
test.describe('customer advance on the server', () => {
  let cadvNo = '', invNo = ''
  test('finance: receives a general advance for Dubai, applies part to an invoice, refunds the rest', async ({ page }) => {
    await signIn(page, 'arjun')
    // other tests leave advances on c3 too (gl-fixes leaves 290): this one must leave the balance where it found it
    const before = (await apiGet<{ customer: string }>(page, '/advances/c3')).customer
    await page.goto('/#/finance/customer-advances')
    await page.getByTestId('cadv-new').click()
    await page.getByTestId('cadv-customer').selectOption('c3')
    await page.getByTestId('cadv-branch').selectOption('BR-DXB')
    await page.getByTestId('cadv-amount').fill('500')
    await page.getByTestId('cadv-ref').fill('TT 88412')
    await shot(page, 'srv-cadv-01-form')
    await page.getByTestId('cadv-save').click()
    await okToast(page, /Advance CADV-\d{4}-\d{5} received/)
    await noServerRefusal(page)
    cadvNo = (await page.locator('.toast').last().textContent())!.match(/CADV-\d{4}-\d{5}/)![0]
    await expect(page.getByTestId('cadv-detail')).toContainText('TT 88412')
    invNo = (await apiPost<{ docNo: string }>(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] })).docNo
    await page.reload()
    await page.getByTestId('cadv-list').getByText(cadvNo).click()
    await expect(page.getByTestId(`cadv-amt-${invNo}`)).toHaveValue('210')
    await page.getByTestId(`cadv-apply-${invNo}`).click()
    await okToast(page, 'Advance applied')
    await expect(page.getByTestId('cadv-detail')).toContainText(`Set against ${invNo}`)
    await expect(page.getByTestId(`cadv-apply-${invNo}`)).toHaveCount(0)
    await shot(page, 'srv-cadv-02-applied')
    await page.getByTestId('cadv-refund').click()
    await expect(page.getByTestId('cadv-refund-amt')).toHaveValue('290')
    await page.getByTestId('cadv-refund-reason').fill('Order cancelled')
    await page.getByTestId('cadv-refund-save').click()
    await okToast(page, 'Refund recorded')
    await noServerRefusal(page)
    await expect(page.locator('main').getByText('Used up')).toBeVisible()
    await expect(page.getByTestId('cadv-refund')).toHaveCount(0) // nothing left: no refund button
    await shot(page, 'srv-cadv-03-refunded')
    expect((await apiGet<{ customer: string }>(page, '/advances/c3')).customer).toBe(before)
  })

  test('sales: no customer advances screen and no access to them', async ({ page }) => {
    await signIn(page, 'aisha')
    expect((await page.request.get('/api/customer-advances')).status()).toBe(403)
    expect((await page.request.post('/api/customer-advances', { data: { partyId: 'c3', amount: '1', bankAccount: '1110', branchId: 'BR-DXB' } })).status()).toBe(403)
  })
})

/* ---------------- Recurring invoices, bills and journals ---------------- */
test.describe('recurring on the server', () => {
  test('finance: a monthly rent bill from last month; "create what is due" makes two real bills, then nothing is due', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/recurring')
    await page.getByTestId('rec-new').click()
    await page.getByTestId('rec-kind-bill').click()
    const name = `Warehouse rent ${uniq()}`
    await page.getByTestId('rec-name').fill(name)
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1)
    const start = new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1)).toISOString().slice(0, 10)
    await page.getByTestId('rec-start').fill(start)
    await page.getByTestId('rec-branch').selectOption('BR-DXB')
    await page.getByTestId('rec-supplier').selectOption('s3')
    await page.getByTestId('rec-account').selectOption('6100')
    await page.getByTestId('rec-net').fill('5000')
    await page.getByTestId('rec-ref').fill('RENT-AQZ')
    await shot(page, 'srv-rec-01-form')
    await page.getByTestId('rec-save').click()
    await okToast(page, 'Recurring profile created')
    await noServerRefusal(page)
    await expect(page.locator('main').getByText(name).first()).toBeVisible()
    await page.getByTestId('rec-run-one').click()
    await okToast(page, '2 documents created')
    await expect(page.getByTestId('rec-detail')).toContainText('Created so far (2)')
    await expect(page.getByTestId('rec-run-one')).toHaveCount(0) // nothing is due any more
    await expect(page.getByTestId('rec-run-now')).toBeVisible()
    await shot(page, 'srv-rec-02-bills-created')
    const bills = await apiGet<{ supplierInvoiceNo: string; total: string }[]>(page, '/purchase-bills')
    expect(bills.filter(b => b.supplierInvoiceNo.startsWith('RENT-AQZ/')).map(b => b.total)).toEqual(['5250.00', '5250.00'])
    // the created bill opens from the profile
    await page.getByTestId('rec-detail').getByRole('button', { name: /^BILL-/ }).first().click()
    await expect(page.getByTestId('doc-facts').getByText(/^RENT-AQZ\//)).toBeVisible()
    await shot(page, 'srv-rec-03-bill-opened')
    await page.keyboard.press('Escape')
    // pause: only Resume and Stop are offered; resume brings the rest back
    await page.getByTestId('rec-pause').click()
    await okToast(page, 'Paused')
    await expect(page.getByTestId('rec-run-now')).toHaveCount(0)
    await expect(page.getByTestId('rec-pause')).toHaveCount(0)
    await page.getByTestId('rec-resume').click()
    await okToast(page, 'Resumed')
    await page.getByTestId('rec-skip').click()
    await okToast(page, 'Next date skipped')
    await page.getByTestId('rec-stop').click()
    await okToast(page, 'Stopped')
    await expect(page.getByTestId('rec-stop')).toHaveCount(0)
    await expect(page.getByTestId('rec-skip')).toHaveCount(0)
    await shot(page, 'srv-rec-04-stopped')
  })

  test('finance: a quarterly AMC invoice billed as a service item; created early, dated today', async ({ page }) => {
    await signIn(page, 'layla')
    const sku = `AMC-${uniq()}`
    await apiPost(page, '/items', { sku, name: 'Maintenance service', uom: 'PCS', kind: 'service', salePrice: '1200' })
    await signIn(page, 'arjun')
    await page.goto('/#/finance/recurring')
    await page.getByTestId('rec-new').click()
    await page.getByTestId('rec-name').fill(`AMC: Corniche ${uniq()}`)
    await page.getByTestId('rec-freq').selectOption('Quarterly')
    await page.getByTestId('rec-branch').selectOption('BR-DXB')
    await page.getByTestId('rec-customer').selectOption('c3')
    const tomorrow = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10)
    await page.getByTestId('rec-start').fill(tomorrow)
    await page.getByTestId('rec-item-0').selectOption(sku)
    await expect(page.getByTestId('rec-line-0')).toHaveValue('Maintenance service')
    await expect(page.getByTestId('rec-price-0')).toHaveValue('1200')
    await shot(page, 'srv-rec-05-invoice-form')
    await page.getByTestId('rec-save').click()
    await okToast(page, 'Recurring profile created')
    await expect(page.getByTestId('rec-run-one')).toHaveCount(0) // not due yet
    await page.getByTestId('rec-run-now').click()
    await okToast(page, 'Next one created early')
    await noServerRefusal(page)
    await expect(page.getByTestId('rec-detail')).toContainText('Created so far (1)')
    await expect(page.getByTestId('rec-detail')).toContainText('1,260.00')
    await shot(page, 'srv-rec-06-invoice-created')
  })

  test('sales and warehouse: no recurring screen', async ({ page }) => {
    for (const who of ['aisha', 'yousuf']) {
      await signIn(page, who)
      expect((await page.request.get('/api/recurring')).status()).toBe(403)
    }
  })
})

/* ---------------- Amortization ---------------- */
test.describe('amortization on the server', () => {
  const ym = (back: number) => { const d = new Date(); const t = d.getFullYear() * 12 + d.getMonth() - back; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
  test('finance: rent of 900 paid from the bank for Dubai over 3 months; posts two ended months, the current month waits', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/amortization')
    await page.getByTestId('amz-new').click()
    const name = `Showroom rent ${uniq()}`
    await page.getByTestId('amz-name').fill(name)
    await page.getByTestId('amz-amount').fill('900')
    await page.getByTestId('amz-account').selectOption('6100')
    await page.getByTestId('amz-start').fill(ym(2))
    await page.getByTestId('amz-months').fill('3')
    await page.getByTestId('amz-branch').selectOption('BR-DXB'); await page.getByTestId('amz-cc').selectOption('SALES') // the branch, and what it was for
    await page.getByTestId('amz-paid').selectOption('1110')
    await shot(page, 'srv-amz-01-form')
    await page.getByTestId('amz-save').click()
    await okToast(page, 'Schedule created and the payment booked to Prepaid Expenses')
    await noServerRefusal(page)
    await expect(page.locator('main').getByText(name)).toBeVisible()
    const mine = async () => (await apiGet<{ name: string; no: string; openJournalNo: string | null; posted: { month: string; amount: string }[] }[]>(page, '/amortizations')).find(a => a.name === name)!
    expect((await mine()).openJournalNo).toBeTruthy()
    // last month is due (the page opens on it)
    await expect(page.getByTestId('amz-month')).toHaveValue(ym(1))
    await page.getByTestId('amz-run').click()
    await okToast(page, `Amortization for ${ym(1)} posted`)
    await expect(page.getByTestId('amz-run')).toBeDisabled() // done: nothing left for that month
    // the month before
    await page.getByTestId('amz-month').fill(ym(2))
    await page.getByTestId('amz-run').click()
    await okToast(page, `Amortization for ${ym(2)} posted`)
    // this month has not ended: the button waits and says why
    await page.getByTestId('amz-month').fill(ym(0))
    await expect(page.getByTestId('amz-run')).toBeDisabled()
    await expect(page.getByTestId('amz-not-ended')).toBeVisible()
    await shot(page, 'srv-amz-02-two-months-posted')
    const a = await mine()
    expect(a.posted.map(p => `${p.month} ${p.amount}`)).toEqual([`${ym(2)} 300.00`, `${ym(1)} 300.00`])
    await expect(page.locator('main').getByText('2 of 3').first()).toBeVisible()
  })

  test('finance: Head Office licence already booked from a bill; booked in the chosen branch; no bank journal', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/amortization')
    await page.getByTestId('amz-new').click()
    const name = `Software licence ${uniq()}`
    await page.getByTestId('amz-name').fill(name)
    await page.getByTestId('amz-amount').fill('1000')
    await page.getByTestId('amz-start').fill(ym(0))
    await page.getByTestId('amz-months').fill('12')
    await page.getByTestId('amz-cc').selectOption('')
    await page.getByTestId('amz-branch').selectOption('BR-AUH')
    await page.getByTestId('amz-paid').selectOption('')
    await shot(page, 'srv-amz-03-head-office')
    await page.getByTestId('amz-save').click()
    await okToast(page, 'Schedule created.')
    const a = (await apiGet<{ name: string; branchId: string; costCentre: string | null; openJournalNo: string | null }[]>(page, '/amortizations')).find(x => x.name === name)!
    expect(a).toMatchObject({ branchId: 'BR-AUH', costCentre: null, openJournalNo: null })
    await expect(page.locator('main').getByText(name)).toBeVisible()
    await expect(page.locator('main table.dt').last()).toContainText('Abu Dhabi') // its branch, in a column of its own
  })

  test('sales and warehouse: no amortization screen and no access', async ({ page }) => {
    for (const who of ['aisha', 'yousuf']) {
      await signIn(page, who)
      const r = await page.request.get('/api/amortizations')
      expect(r.status(), who).toBe(403)
      await page.goto('/#/finance/amortization')
      await expect(page.getByTestId('amz-new')).toHaveCount(0)
    }
    await shot(page, 'srv-amz-04-no-access')
  })
})

/* ---------------- Expense claims ---------------- */
test.describe('expense claims on the server', () => {
  let emp = '', empName = '', claimNo = ''
  test('HR: the employee list is filled; submits taxi and a parking tax invoice for a Dubai employee', async ({ page }) => {
    await signIn(page, 'mariam')
    const M = new Date().toISOString().slice(0, 7), u = uniq()
    empName = `Ravi Menon ${u}`
    emp = (await apiPost<{ id: string }>(page, '/employees', { docsLater: true, name: empName, nationality: 'Indian', department: 'Sales', designation: 'Sales Executive', branchId: 'BR-DXB', joinDate: `${M}-01`, basic: '4000', housing: '1000', transport: '500',
      visaExpiry: '2027-10-01', eidNo: `784-1991-12${String(Date.now()).slice(-5)}-1`, eidExpiry: '2027-10-01', passportNo: `P1${u}`, passportExpiry: '2030-01-01', laborCardNo: `1000000${String(Date.now()).slice(-7)}`, payMethod: 'cash', leaveBalance: 0 })).id
    await page.goto('/#/hr/claims')
    await page.getByTestId('claim-new').click()
    await expect(page.getByTestId('claim-emp').locator('option', { hasText: empName })).toHaveCount(1)
    await page.getByTestId('claim-emp').selectOption(emp)
    await page.getByTestId('claim-desc-0').fill('Taxi to customs')
    await page.getByTestId('claim-acc-0').selectOption('6200')
    await page.getByTestId('claim-amt-0').fill('85')
    await page.getByRole('button', { name: 'Add line' }).click()
    await page.getByTestId('claim-desc-1').fill('Parking')
    await page.getByTestId('claim-acc-1').selectOption('6700')
    await page.getByTestId('claim-amt-1').fill('40')
    await page.getByTestId('claim-vat-1').check()
    await expect(page.locator('.drawer')).toContainText('127.00')
    await shot(page, 'srv-exc-01-new-claim')
    await page.getByTestId('claim-save').click()
    await okToast(page, 'Claim submitted for approval')
    await noServerRefusal(page)
    // the claim opens; HR cannot approve or pay
    await expect(page.locator('.drawer')).toContainText(empName)
    await expect(page.getByTestId('claim-approve')).toHaveCount(0)
    await expect(page.getByTestId('claim-pay')).toHaveCount(0)
    claimNo = (await page.locator('.drawer h2, .drawer .drawer-title').first().innerText()).match(/EXC-[\w-]+/)?.[0] ?? ''
    expect(claimNo).toMatch(/^EXC-/)
    await shot(page, 'srv-exc-02-submitted')
  })

  test('finance: approves (the expense is booked), then reimburses from the bank; each button goes once used', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/hr/claims')
    await expect(page.getByTestId('claim-new')).toHaveCount(0) // Finance decides, HR raises
    await page.locator('main').getByText(claimNo).click()
    await expect(page.locator('.drawer')).toContainText(empName)
    await expect(page.getByTestId('claim-pay')).toHaveCount(0) // only once approved
    await page.getByTestId('claim-approve').click()
    await okToast(page, `${claimNo} approved`)
    await expect(page.getByTestId('claim-approve')).toHaveCount(0)
    await expect(page.getByTestId('claim-reject')).toHaveCount(0)
    await expect(page.locator('.drawer .postings')).toContainText('2310')
    await shot(page, 'srv-exc-03-approved')
    await page.getByTestId('claim-bank').selectOption('1110')
    await page.getByTestId('claim-pay').click()
    await okToast(page, `${claimNo} reimbursed`)
    await expect(page.getByTestId('claim-pay')).toHaveCount(0)
    await expect(page.locator('.drawer')).toContainText('Paid')
    await shot(page, 'srv-exc-04-paid')
  })

  test('finance: rejecting needs a reason', async ({ page }) => {
    await signIn(page, 'layla')
    const c = await apiPost<{ id: string; no: string }>(page, '/expense-claims', { empId: emp, lines: [{ account: '6700', description: 'Dinner with friends', amount: '300' }] })
    await page.goto('/#/hr/claims')
    await page.locator('main').getByText(c.no).click()
    await page.getByTestId('claim-reject').click()
    await expect(page.locator('.toast').last()).toContainText('Say why the claim is rejected')
    await page.getByTestId('claim-note').fill('Not a business expense')
    await page.getByTestId('claim-reject').click()
    await okToast(page, `${c.no} rejected`)
    await expect(page.locator('.drawer')).toContainText('Rejected: Not a business expense')
    await expect(page.getByTestId('claim-approve')).toHaveCount(0)
    await shot(page, 'srv-exc-05-rejected')
  })

  test('sales and warehouse: no claims and no access', async ({ page }) => {
    for (const who of ['aisha', 'yousuf']) {
      await signIn(page, who)
      expect((await page.request.get('/api/expense-claims')).status(), who).toBe(403)
    }
  })
})

/* ---------------- Recruitment ---------------- */
test.describe('recruitment on the server', () => {
  test('HR: opens a job, adds an applicant, shortlists, interviews, scores, offers and hires; each button only at its step', async ({ page }) => {
    await signIn(page, 'mariam')
    await page.goto('/#/hr/recruitment')
    await page.getByTestId('rec-new-job').click()
    const title = `Accountant ${uniq()}`
    await page.getByTestId('rec-job-title').fill(title)
    await page.getByTestId('rec-job-branch').selectOption('BR-AUH')
    await page.getByTestId('rec-job-min').fill('6000')
    await page.getByTestId('rec-job-max').fill('9000')
    await page.getByTestId('rec-job-skills').fill('VAT, Excel')
    await shot(page, 'srv-hire-01-new-job')
    await page.getByTestId('rec-job-save').click()
    await okToast(page, 'Job opening created')
    await noServerRefusal(page)
    await expect(page.getByTestId('rec-job-info')).toContainText('0 of 1 hired')
    await page.getByTestId('rec-new-app').click()
    const first = `Sara${uniq()}`
    await page.getByTestId('rec-app-name').fill(`${first} Khan`)
    await page.getByTestId('rec-app-email').fill(`${first.toLowerCase()}@example.com`)
    await page.getByTestId('rec-app-years').fill('5')
    await page.getByTestId('rec-app-expected').fill('8000')
    await page.getByTestId('rec-app-skills').fill('VAT, Excel')
    await page.getByTestId('rec-app-save').click()
    await okToast(page, 'Applicant added')
    await expect(page.getByTestId('rec-detail')).toBeVisible()
    await expect(page.getByTestId('rec-iv-book')).toHaveCount(0)
    await page.getByTestId('rec-shortlist').click()
    await okToast(page, 'Shortlisted')
    await expect(page.getByTestId('rec-shortlist')).toHaveCount(0)
    await page.getByTestId('rec-iv-with').fill('Layla Haddad')
    await page.getByTestId('rec-iv-book').click()
    await okToast(page, 'Interview booked')
    await expect(page.getByTestId('rec-offer')).toHaveCount(0) // score first
    await page.getByTestId('rec-score').selectOption('4')
    await page.getByTestId('rec-score-save').click()
    await okToast(page, 'Interview scored')
    await page.getByTestId('rec-offer-basic').fill('5500')
    await page.getByTestId('rec-offer-housing').fill('2000')
    await shot(page, 'srv-hire-02-offer')
    await page.getByTestId('rec-offer').click()
    await okToast(page, 'Offer recorded')
    await page.getByTestId('rec-hire').click()
    await okToast(page, 'hired and added to Employees')
    await expect(page.getByTestId('rec-hire')).toHaveCount(0)
    await expect(page.getByTestId('rec-reject')).toHaveCount(0)
    await expect(page.getByTestId('rec-detail')).toContainText('Now an employee')
    await expect(page.getByTestId('rec-job-info')).toContainText('1 of 1 hired')
    await shot(page, 'srv-hire-03-hired')
    const emps = (await apiGet<{ rows: { name: string; basic: string; branchId: string }[] }>(page, '/employees?status=all')).rows
    expect(emps.find(e => e.name === `${first} Khan`)).toMatchObject({ basic: '5500.00', branchId: 'BR-AUH' })
  })

  test('HR: a rejection needs a reason; an opening can be put on hold and reopened', async ({ page }) => {
    await signIn(page, 'mariam')
    const j = await apiPost<{ id: string; no: string; title: string }>(page, '/job-openings', { title: `Storekeeper ${uniq()}`, department: 'Warehouse', branchId: 'BR-SHJ', positions: 2, payMin: '3000', payMax: '4500' })
    await apiPost(page, `/job-openings/${j.id}/applicants`, { name: 'Ali Raza', phone: '+971500000001', source: 'Walk-in' })
    await page.goto('/#/hr/recruitment')
    await page.getByTestId(`rec-job-${j.no}`).click()
    await page.getByTestId('rec-card-Ali').click()
    await page.getByTestId('rec-reject').click()
    await expect(page.locator('.toast').last()).toContainText('Give a reason')
    await page.getByTestId('rec-reject-why').fill('No forklift licence')
    await page.getByTestId('rec-reject').click()
    await okToast(page, 'Applicant rejected')
    await expect(page.getByTestId('rec-detail')).toContainText('Not taken forward: No forklift licence')
    await page.getByTestId('rec-job-hold').click()
    await okToast(page, 'Opening on hold')
    await expect(page.getByTestId('rec-new-app')).toHaveCount(0)
    await page.getByTestId('rec-job-reopen').click()
    await okToast(page, 'Opening reopened')
    await expect(page.getByTestId('rec-new-app')).toBeVisible()
    await shot(page, 'srv-hire-04-rejected-reopened')
  })

  test('sales and warehouse: no recruitment', async ({ page }) => {
    for (const who of ['aisha', 'yousuf']) {
      await signIn(page, who)
      expect((await page.request.get('/api/recruitment')).status(), who).toBe(403)
    }
  })
})

/* ---------------- Estimates and BOQ ---------------- */
test.describe('estimates on the server', () => {
  let title = ''
  test('sales: starts an estimate, builds the BOQ (a stock item, a subcontractor bid), changes the markup and submits', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/projects/estimates')
    await page.getByTestId('est-new').click()
    title = `Warehouse lighting ${uniq()}`
    await page.getByTestId('estf-customer').selectOption('c1')
    await page.getByTestId('estf-title').fill(title)
    await page.getByTestId('estf-save').click()
    await okToast(page, 'Estimate started')
    await noServerRefusal(page)
    await page.getByTestId('estl-desc').fill('LED high bay fittings supply and install')
    await page.getByTestId('estl-qty').fill('400')
    await page.getByTestId('estl-sku').selectOption('LED-12')
    await page.getByTestId('estl-mat').fill('35')
    await page.getByTestId('estl-hrs').fill('0.5')
    await page.getByTestId('estl-add').click()
    await okToast(page, 'BOQ line added')
    await page.getByTestId('estl-desc').fill('Cable tray 300 mm')
    await page.getByTestId('estl-qty').fill('120')
    await page.getByTestId('estl-mat').fill('40')
    await page.getByTestId('estl-hrs').fill('0.4')
    await page.getByTestId('estl-add').click()
    await okToast(page, 'BOQ line added')
    await expect(page.getByTestId('est-boq')).toContainText('Cable tray 300 mm')
    await page.locator('[data-testid^="est-bid-"]').last().click()
    await page.getByTestId('estb-supplier').selectOption('s3')
    await page.getByTestId('estb-rate').fill('50')
    await page.getByTestId('estb-save').click()
    await okToast(page, 'Bid recorded')
    await page.locator('select[data-testid^="est-sub-"]').last().selectOption('s3')
    await expect(page.locator('select[data-testid^="est-sub-"]').last()).toHaveValue('s3')
    await page.getByTestId('est-markupPct').fill('25')
    await page.getByTestId('est-markupPct').blur()
    await expect(page.locator('.toast', { hasText: 'Someone else changed' })).toHaveCount(0)
    await expect(page.getByTestId('est-markupPct')).toHaveValue('25')
    await shot(page, 'srv-est-01-boq')
    await page.getByTestId('est-submit').click()
    await okToast(page, 'Submitted for approval')
    await expect(page.getByTestId('est-submit')).toHaveCount(0)
    await expect(page.getByTestId('est-add')).toHaveCount(0) // no more edits once submitted
    await expect(page.getByTestId('est-approve')).toHaveCount(0) // sales does not approve
    const e = (await apiGet<{ title: string; lines: { subcontract?: string }[]; markupPct: number; status: string }[]>(page, '/estimates')).find(x => x.title === title)!
    expect(e).toMatchObject({ status: 'Submitted', markupPct: 25 })
    expect(e.lines.map(l => l.subcontract ?? '')).toEqual(['', 's3'])
  })

  test('finance approves; sales sends, revises once, sends again and records the award: a material request for what is short', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/projects/estimates')
    await page.locator('main').getByText(title).first().click()
    await page.getByTestId('est-approve').click()
    await okToast(page, 'Estimate approved')
    await expect(page.getByTestId('est-approve')).toHaveCount(0)
    await shot(page, 'srv-est-02-approved')
    await signIn(page, 'aisha')
    await page.goto('/#/projects/estimates')
    await page.locator('main').getByText(title).first().click()
    await page.getByTestId('est-send').click(); await throughViewer(page)
    await okToast(page, 'marked as sent')
    await page.getByTestId('est-revise').click()
    await okToast(page, 'Revision created')
    await expect(page.locator('.est-detail')).toContainText('rev 1')
    await expect(page.getByTestId('est-add')).toBeVisible() // the revision is a draft
    await page.getByTestId('est-submit').click()
    await okToast(page, 'Submitted for approval')
    await signIn(page, 'arjun')
    await page.goto('/#/projects/estimates')
    await page.locator('main').getByText(title).first().click()
    await page.getByTestId('est-approve').click()
    await okToast(page, 'Estimate approved')
    await signIn(page, 'aisha')
    await page.goto('/#/projects/estimates')
    await page.locator('main').getByText(title).first().click()
    await page.getByTestId('est-send').click(); await throughViewer(page)
    await okToast(page, 'marked as sent')
    await page.getByTestId('est-win').click()
    await page.getByTestId('estw-po').fill('LOA-5521')
    await shot(page, 'srv-est-03-award')
    await page.getByTestId('estw-save').click()
    await okToast(page, 'created with the estimate as its budget')
    await expect(page.getByTestId('est-win')).toHaveCount(0)
    await expect(page.getByTestId('est-revise')).toHaveCount(0)
    await expect(page.getByTestId('est-info')).toContainText('won on LOA-5521')
    await expect(page.getByTestId('est-info')).toContainText('material request MR-')
    await shot(page, 'srv-est-04-won')
  })

  test('sales: a lost proposal needs a reason', async ({ page }) => {
    await signIn(page, 'aisha')
    const e = await apiPost<{ id: string; version: number; title: string }>(page, '/estimates', { customerId: 'c2', title: `Showroom fit-out ${uniq()}`, trade: 'fitout', branchId: 'BR-DXB' })
    const L = { id: 'x1', section: 'Finishes', description: 'Gypsum ceiling', unit: 'm²', qty: 200, matPer: 1, matRate: 30, wastage: 5, labourHrs: 0.5, crew: 'Carpenter', equipHrs: 0, equipRate: 0 }
    const r = await page.request.put(`/api/estimates/${e.id}`, { data: { overheadPct: 12, contingencyPct: 3, markupPct: 20, supply: 'turnkey', validDays: 30, lines: [L], version: e.version } })
    expect(r.status()).toBe(200)
    await apiPost(page, `/estimates/${e.id}/submit`, {})
    await signIn(page, 'arjun')
    await apiPost(page, `/estimates/${e.id}/approve`, {})
    await signIn(page, 'aisha')
    await apiPost(page, `/estimates/${e.id}/send`, {})
    await page.goto('/#/projects/estimates')
    await page.locator('main').getByText(e.title).first().click()
    await page.getByTestId('est-lost').click()
    await page.getByTestId('est-lost-save').click()
    await expect(page.locator('.toast').last()).toContainText('Say why it was lost')
    await page.getByLabel('Reason').fill('Price')
    await page.getByTestId('est-lost-save').click()
    await okToast(page, 'Marked as lost')
    await expect(page.getByTestId('est-info')).toContainText('lost: Price')
    await shot(page, 'srv-est-05-lost')
  })
})

/* ---------------- CRM: leads, tasks and activities, campaigns, contacts ---------------- */
type L = { id: string; no: string; name: string; email: string; status: string; owner: string }
type A = { id: string; no: string; subject: string; status: string; relKind: string; relId: string; outcome?: string }
test.describe('CRM on the server', () => {
  test('sales: adds a lead, works it to qualified, logs a call with a follow-up, converts it to a customer and a deal; each button only at its step', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/crm/leads')
    await noServerRefusal(page)
    await page.getByTestId('lead-new').click()
    const u = uniq(), email = `omar.${u.toLowerCase()}@skytowers.example`
    await page.getByTestId('lead-name').fill(`Omar ${u}`)
    await page.getByTestId('lead-company').fill(`Sky Towers ${u} LLC`)
    await page.getByTestId('lead-email').fill(email)
    await page.getByTestId('lead-phone').fill('+971501234567')
    await page.getByTestId('lead-rating').selectOption('Hot')
    await page.getByTestId('lead-value').fill('48000')
    await shot(page, 'srv-crm-01-new-lead')
    await page.getByTestId('lead-save').click()
    await okToast(page, 'Lead added')
    await noServerRefusal(page)
    const lead = (await apiGet<L[]>(page, '/leads')).find(l => l.email === email)!
    expect(lead).toMatchObject({ status: 'New' })
    expect(lead.owner).not.toBe('')
    // a lead not yet converted: Convert, Edit and Not qualified are offered; Reopen is not
    await expect(page.getByTestId('lead-convert')).toBeVisible()
    await expect(page.getByTestId('lead-reopen')).toHaveCount(0)
    await page.getByTestId('lead-status-Contacted').click()
    await okToast(page, 'marked contacted')
    await page.getByTestId('lead-status-Qualified').click()
    await okToast(page, 'marked qualified')
    // log a call on the lead, then close it with a follow-up
    await page.getByTestId('ap-call').click()
    await page.getByTestId('act-subject').fill('Walk through the switchgear quote')
    await page.getByTestId('act-save').click()
    await okToast(page, 'Call scheduled')
    const call = (await apiGet<A[]>(page, '/activities')).find(a => a.relId === lead.id && a.subject === 'Walk through the switchgear quote')!
    await page.goto('/#/crm/leads')
    await page.getByTestId('lead-tab-All').click()
    await page.getByRole('row', { name: new RegExp(lead.no) }).click()
    await page.getByTestId(`ap-done-${call.no}`).click()
    await page.getByTestId('act-done-outcome').fill('Wants a revised price for 3 panels')
    await page.getByTestId('act-done-next').check()
    await page.getByTestId('act-done-next-subject').fill('Send revised price')
    await shot(page, 'srv-crm-02-call-done-follow-up')
    await page.getByTestId('act-done-save').click()
    await okToast(page, 'Next follow-up scheduled')
    await expect(page.getByTestId(`ap-done-${call.no}`)).toHaveCount(0)
    const acts = (await apiGet<A[]>(page, '/activities')).filter(a => a.relId === lead.id)
    expect(acts.find(a => a.id === call.id)).toMatchObject({ status: 'Done', outcome: 'Wants a revised price for 3 panels' })
    expect(acts.find(a => a.subject === 'Send revised price')).toMatchObject({ status: 'Open' })
    // convert into a new customer, a contact and a deal
    await page.getByTestId('lead-convert').click()
    await expect(page.getByTestId('conv-mode')).toHaveValue('new')
    await page.getByTestId('conv-amount').fill('48000')
    await shot(page, 'srv-crm-03-convert')
    await page.getByTestId('conv-save').click()
    await okToast(page, 'converted: customer, contact and deal created')
    await expect(page.locator('.drawer')).toContainText(`Sky Towers ${u} LLC`)
    const after = (await apiGet<L[]>(page, '/leads')).find(l => l.id === lead.id)!
    expect(after.status).toBe('Converted')
    await page.goto('/#/crm/leads')
    await page.getByTestId('lead-tab-Converted').click()
    await page.getByRole('row', { name: new RegExp(lead.no) }).click()
    // once converted, nothing is left to do on it
    for (const b of ['lead-convert', 'lead-edit', 'lead-unqualify', 'lead-reopen', 'ap-task', 'ap-call', 'ap-meeting']) await expect(page.getByTestId(b)).toHaveCount(0)
    const late = await page.request.post('/api/activities', { data: { type: 'Task', subject: 'Late follow-up', due: '2026-12-10', related: { kind: 'lead', id: lead.id } } })
    expect(late.status()).toBe(400)
    await shot(page, 'srv-crm-04-converted-no-buttons')
    // the contact came across with the customer
    const cons = await apiGet<{ name: string; email: string }[]>(page, '/contacts')
    expect(cons.some(c => c.email.toLowerCase() === email)).toBe(true)
  })

  test('sales: "not qualified" needs a reason, then only Reopen is offered; a task on the Activities page can be cancelled', async ({ page }) => {
    await signIn(page, 'aisha')
    const u = uniq()
    const lead = await apiPost<L>(page, '/leads', { name: `Rana ${u}`, company: `Gulf Fit-out ${u}`, email: `rana.${u.toLowerCase()}@gulffit.example`, source: 'Website', city: 'Dubai', owner: 'Aisha' })
    await page.goto('/#/crm/leads')
    await page.getByRole('row', { name: new RegExp(lead.no) }).click()
    await page.getByTestId('lead-unqualify').click()
    await page.getByTestId('lead-unq-save').click()
    await expect(page.locator('.toast').last()).toHaveClass(/err/)
    await page.getByTestId('lead-unq-reason').fill('Only buys abroad')
    await page.getByTestId('lead-unq-save').click()
    await okToast(page, 'marked not qualified')
    await expect(page.getByTestId('lead-reopen')).toBeVisible()
    await expect(page.getByTestId('lead-convert')).toHaveCount(0)
    await expect(page.getByTestId('lead-unqualify')).toHaveCount(0)
    await page.getByTestId('lead-reopen').click()
    await okToast(page, 'marked contacted')
    await expect(page.getByTestId('lead-convert')).toBeVisible()
    // a task from the Activities page, then cancelled from the lead
    await page.goto('/#/crm/activities')
    await page.getByTestId('act-new-Task').click()
    await page.getByTestId('act-rel-kind').selectOption('lead')
    await page.getByTestId('act-rel').selectOption(lead.id)
    await page.getByTestId('act-subject').fill(`Send datasheets ${u}`)
    await page.getByTestId('act-save').click()
    await okToast(page, 'Task scheduled')
    await expect(page.getByTestId('act-list')).toContainText(`Send datasheets ${u}`)
    const t = (await apiGet<A[]>(page, '/activities')).find(a => a.subject === `Send datasheets ${u}`)!
    await page.goto('/#/crm/leads')
    await page.getByRole('row', { name: new RegExp(lead.no) }).click()
    await page.getByTestId(`ap-cancel-${t.no}`).click()
    await okToast(page, 'Cancelled')
    await expect(page.getByTestId(`ap-cancel-${t.no}`)).toHaveCount(0)
    expect((await apiGet<A[]>(page, '/activities')).find(a => a.id === t.id)!.status).toBe('Cancelled')
    await shot(page, 'srv-crm-05-unqualified-reopened-task-cancelled')
  })

  test('sales: adds a contact, makes them the main contact, opts them in and logs a call', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/crm/contacts')
    await page.getByTestId('con-new').click()
    const u = uniq(), name = `Hassan ${u}`
    await page.getByTestId('con-name').fill(name)
    await page.getByTestId('con-party').selectOption('c2')
    await page.getByTestId('con-email').fill(`hassan.${u.toLowerCase()}@example.com`)
    await page.getByTestId('con-phone').fill('+971502223344')
    await shot(page, 'srv-crm-06-new-contact')
    await page.getByTestId('con-save').click()
    await okToast(page, 'Contact added')
    await noServerRefusal(page)
    const c = (await apiGet<{ id: string; name: string; primary: boolean; optIn: boolean }[]>(page, '/contacts')).find(x => x.name === name)!
    await page.getByTestId('con-filter').fill(u)
    if (!c.primary) {
      await page.getByTestId(`con-main-${c.id}`).click()
      await okToast(page, 'Main contact changed')
    }
    await expect(page.getByTestId(`con-main-${c.id}`)).toHaveCount(0)
    await page.getByTestId(`con-opt-${c.id}`).click()
    await expect(page.getByTestId(`con-opt-${c.id}`)).toBeChecked()
    await page.getByTestId(`con-log-${c.id}`).click()
    await page.getByTestId('con-touch-note').fill('Asked for the new catalogue')
    await page.getByTestId('con-touch-save').click()
    await okToast(page, 'Saved')
    const after = (await apiGet<{ id: string; primary: boolean; optIn: boolean }[]>(page, '/contacts')).find(x => x.id === c.id)!
    expect(after).toMatchObject({ primary: true, optIn: true })
    await shot(page, 'srv-crm-07-contact-main-opted-in')
  })

  test('owner: creates an email campaign, which says what it needs before it can be sent, and records spend', async ({ page }) => {
    await signIn(page, 'layla')
    await page.goto('/#/crm/campaigns')
    await page.getByTestId('cmp-new').click()
    const name = `Summer switchgear ${uniq()}`
    await page.getByTestId('cmp-name').fill(name)
    await page.getByTestId('cmp-channel').selectOption('Email')
    await page.getByTestId('cmp-budget').fill('5000')
    await page.getByTestId('cmp-message').fill('10% off panels until 31 Aug. Reply to this email to book.')
    await shot(page, 'srv-crm-08-new-campaign')
    await page.getByTestId('cmp-save').click()
    await okToast(page, 'Campaign created')
    await noServerRefusal(page)
    await expect(page.locator('main')).toContainText(name)
    // campaigns really go out since 24 Dec (the CRM messages spec): without a mail account and a subject there is nothing to send yet
    await expect(page.getByTestId('cmp-why')).toContainText('Email sending is not set up')
    await expect(page.getByTestId('cmp-why')).toContainText('Write the subject')
    await expect(page.getByTestId('cmp-send')).toHaveCount(0)
    await page.getByTestId('cmp-spend').fill('1200')
    await page.getByTestId('cmp-spend-save').click()
    await okToast(page, 'Spend recorded')
    const cmp = (await apiGet<{ name: string; spent: string | number; sentOn: string | null }[]>(page, '/campaigns')).find(x => x.name === name)!
    expect(Number(cmp.spent)).toBe(1200)
    expect(cmp.sentOn).toBeNull()
    await shot(page, 'srv-crm-09-campaign-spend')
  })

  test('finance sees CRM but cannot add; HR and warehouse have no CRM', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/crm/leads')
    await expect(page.getByTestId('lead-list')).toBeVisible()
    await expect(page.getByTestId('lead-new')).toHaveCount(0)
    await page.goto('/#/crm/activities')
    await expect(page.getByTestId('act-new-Task')).toHaveCount(0)
    await page.goto('/#/crm/contacts')
    await expect(page.getByTestId('con-new')).toHaveCount(0)
    expect((await page.request.post('/api/leads', { data: { name: 'X', source: 'Website' } })).status()).toBe(403)
    await shot(page, 'srv-crm-10-finance-view-only')
    for (const who of ['mariam', 'yousuf']) {
      await signIn(page, who)
      for (const p of ['/leads', '/activities', '/campaigns', '/contacts']) expect((await page.request.get('/api' + p)).status(), `${who} ${p}`).toBe(403)
    }
  })
})

/* ---------------- Bank rules and bank statement lines ---------------- */
test.describe('bank rules and statement lines on the server', () => {
  test('finance: makes a rule, tries a narrative, imports a statement, books a line by the rule, records a receipt and a bank charge; each line\'s button goes once it is matched', async ({ page }) => {
    await signIn(page, 'arjun')
    const u = uniq(), word = `DEWA${u}`
    await page.goto('/#/finance/bank-rules')
    await noServerRefusal(page)
    await page.getByTestId('br-new').click()
    await page.getByTestId('br-name').fill(`DEWA bills ${u}`)
    await page.getByTestId('br-contains').fill(word)
    await page.getByTestId('br-dir').selectOption('Money out')
    await page.getByTestId('br-account').selectOption('6300')
    await page.getByTestId('br-vat').check()
    await shot(page, 'srv-bank-01-new-rule')
    await page.getByTestId('br-save').click()
    await okToast(page, 'Rule created')
    await noServerRefusal(page)
    await expect(page.getByTestId('br-form')).toHaveCount(0)
    await expect(page.getByTestId('br-list')).toContainText(`DEWA bills ${u}`)
    await page.getByTestId('br-test').fill(`${word} BILL PAYMENT 2004561237`)
    await expect(page.getByTestId('br-test-result')).toContainText(`DEWA bills ${u}`)
    const rules = await apiGet<{ id: string; name: string; contains: string[]; vat: boolean; active: boolean }[]>(page, '/bank-rules')
    const rule = rules.find(r => r.name === `DEWA bills ${u}`)!
    expect(rule).toMatchObject({ contains: [word], vat: true, active: true })
    const order = rules.findIndex(r => r.id === rule.id) + 1
    // switched off it does not fit; on again it does
    await page.getByTestId(`br-toggle-${order}`).click()
    await expect(page.getByTestId('br-test-result')).toContainText('No rule fits')
    await page.getByTestId(`br-toggle-${order}`).click()
    await expect(page.getByTestId('br-test-result')).toContainText(`DEWA bills ${u}`)
    await shot(page, 'srv-bank-02-rule-list-and-test')
    // a statement with the DEWA bill, money in quoting an invoice, and a bank charge
    const inv2 = await apiPost<{ id: string; docNo: string; total: string }>(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '137' }] })
    const total = Number(inv2.total)
    const T = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), cents = (Number.parseInt(u, 36) % 90 + 10) / 100
    const csv = `Date,Description,Amount\n${T},${word} BILL PAYMENT 2004561237,-${(1050 + cents).toFixed(2)}\n${T},TRF FROM CUSTOMER ${inv2.docNo},${total.toFixed(2)}\n${T},BANK CHARGES ${u},-${(26 + cents).toFixed(2)}\n`
    await page.goto('/#/finance/bank')
    await page.getByTestId('bank-import').setInputFiles({ name: `statement-${u}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await okToast(page, /3 new lines/)
    await noServerRefusal(page)
    const bm = page.getByTestId('bank-match')
    await expect(bm).toContainText(`${word} BILL PAYMENT`)
    await shot(page, 'srv-bank-03-statement-imported')
    // reading the same file again adds nothing
    await page.getByTestId('bank-import').setInputFiles({ name: `statement-${u}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(page.locator('.toast').last()).toContainText('nothing new')
    for (const [text, toast] of [[`${word} BILL PAYMENT`, 'Booked by the rule'], [`TRF FROM CUSTOMER ${inv2.docNo}`, 'Receipt recorded'], [`BANK CHARGES ${u}`, 'Bank charge booked']] as const) {
      const row = bm.getByRole('row', { name: new RegExp(text) })
      await row.getByRole('button').click()
      await okToast(page, toast)
      await expect(bm.getByRole('row', { name: new RegExp(text) })).toHaveCount(0)
    }
    await shot(page, 'srv-bank-04-all-matched')
    const feed = (await apiGet<{ narrative: string; matchedKind: string | null; matchedDoc: string | null }[]>(page, '/bank-feed')).filter(f => f.narrative.includes(u) || f.narrative.includes(inv2.docNo))
    expect(feed.map(f => f.matchedKind).sort()).toEqual(['charge', 'receipt', 'rule'])
    expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === inv2.id)!.outstanding)).toBe(0)
    expect((await apiGet<{ id: string; used: number }[]>(page, '/bank-rules')).find(r => r.id === rule.id)!.used).toBe(1)
  })

  test('a rule to a bank account is refused with a clear message; sales, warehouse and HR have no bank rules', async ({ page }) => {
    await signIn(page, 'arjun')
    const r = await page.request.post('/api/bank-rules', { data: { name: 'Wrong', contains: 'X', direction: 'Money out', account: '1110' } })
    expect(r.status()).toBe(400)
    expect((await r.json()).message).toContain('not a bank account')
    for (const who of ['aisha', 'yousuf', 'mariam']) {
      await signIn(page, who)
      for (const p of ['/bank-rules', '/bank-feed']) expect((await page.request.get('/api' + p)).status(), `${who} ${p}`).toBe(403)
    }
  })
})

/* ---------------- UI gap audit on the screens built today: "+ New" opens a popup over the form, keeps what was typed, picks the new record ---------------- */
test.describe('new records from the screens built today', () => {
  const popup = (page: Page) => page.locator('.drawer.drawer-quick').last()
  test('sales: a new customer from a contact\'s Company list and from a task about a customer; the typed text stays and the new one is picked', async ({ page }) => {
    await signIn(page, 'aisha')
    const u = uniq()
    await page.goto('/#/crm/contacts')
    await page.getByTestId('con-new').click()
    await page.getByTestId('con-name').fill(`Nadia ${u}`)
    await page.getByTestId('con-email').fill(`nadia.${u.toLowerCase()}@example.com`)
    await page.getByTestId('con-party').selectOption('__new__')
    await expect(popup(page)).toContainText('New customer')
    await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(`Palm Lighting ${u}`)
    await popup(page).getByTestId('party-phone').fill('+971 4 555 0199')
    await completeTax(popup(page)) // round 3 (13 Dec): the popup also asks what the VAT status needs
    await shot(page, 'gap-crm-01-contact-new-customer-popup')
    await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.locator('.toast').last()).toContainText('New customer created')
    await expect(page.locator('.drawer-quick')).toHaveCount(0)
    await expect(page.getByTestId('con-party').locator('option:checked')).toHaveText(`Palm Lighting ${u}`)
    await expect(page.getByTestId('con-name')).toHaveValue(`Nadia ${u}`)
    await page.getByTestId('con-save').click()
    await okToast(page, 'Contact added')
    // a task about a customer
    await page.goto('/#/crm/activities')
    await page.getByTestId('act-new-Task').click()
    await page.getByTestId('act-subject').fill(`Site survey ${u}`)
    await page.getByTestId('act-rel-kind').selectOption('customer')
    await page.getByTestId('act-rel').selectOption('__new__')
    await expect(popup(page)).toContainText('New customer')
    await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(`Marina Towers ${u}`)
    await popup(page).getByTestId('party-phone').fill('+971 4 555 0198')
    await completeTax(popup(page))
    await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.locator('.toast').last()).toContainText('New customer created')
    await expect(page.getByTestId('act-rel').locator('option:checked')).toHaveText(`Marina Towers ${u}`)
    await expect(page.getByTestId('act-subject')).toHaveValue(`Site survey ${u}`)
    await shot(page, 'gap-crm-02-task-new-customer-picked')
    await page.getByTestId('act-save').click()
    await okToast(page, 'Task scheduled')
  })

  test('finance: a new expense account from a recurring bill; the bill keeps what was typed', async ({ page }) => {
    await signIn(page, 'arjun')
    const u = uniq()
    await page.goto('/#/finance/recurring')
    await page.getByTestId('rec-new').click()
    await page.getByTestId('rec-kind-bill').click()
    await page.getByTestId('rec-name').fill(`Cleaning ${u}`)
    await page.getByTestId('rec-account').selectOption('__new__')
    const q = page.locator('.drawer').last()
    await expect(q).toContainText('New ledger account')
    await q.getByTestId('acc-name').fill(`Office Cleaning ${u}`)
    await shot(page, 'gap-rec-01-new-account-popup')
    await q.getByTestId('acc-save').click()
    await expect(page.locator('.toast').last()).toContainText('created')
    await expect(page.getByTestId('rec-account').locator('option:checked')).toContainText(`Office Cleaning ${u}`)
    await expect(page.getByTestId('rec-name')).toHaveValue(`Cleaning ${u}`)
    await shot(page, 'gap-rec-02-new-account-picked')
  })

  test('HR: a new employee from an expense claim; the claim lines stay and the new employee is picked', async ({ page }) => {
    await signIn(page, 'mariam')
    const u = uniq()
    await page.goto('/#/hr/claims')
    await page.getByTestId('claim-new').click()
    await page.getByTestId('claim-desc-0').fill(`Taxi to customs ${u}`)
    await page.getByTestId('claim-amt-0').fill('85')
    await page.getByTestId('claim-emp').selectOption('__new_employee')
    const f = page.getByTestId('claim-new-emp')
    await expect(f.getByTestId('emp-form')).toBeVisible()
    await f.getByTestId('emp-name').fill(`Ravi Kumar ${u}`)
    await f.getByTestId('emp-designation').fill('Storekeeper')
    await f.getByTestId('emp-basic').fill('3500')
    await f.getByTestId('emp-pay-method').selectOption('cash')
    await f.getByTestId('emp-docs-later').check()
    await shot(page, 'gap-exc-01-new-employee-in-claim')
    await f.getByTestId('emp-save').click()
    await okToast(page, `Ravi Kumar ${u} added as`)
    await expect(page.getByTestId('claim-new-emp')).toHaveCount(0)
    await expect(page.getByTestId('claim-emp').locator('option:checked')).toHaveText(`Ravi Kumar ${u}`)
    await expect(page.getByTestId('claim-desc-0')).toHaveValue(`Taxi to customs ${u}`)
    await page.getByTestId('claim-save').click()
    await okToast(page, 'Claim submitted')
    await shot(page, 'gap-exc-02-claim-for-new-employee')
  })
})
