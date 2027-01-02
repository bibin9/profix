import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* Functionality list, item 5: material requests, supplier quotes, supplier scorecards, letters of credit and trust
   receipts on the server. Each scenario is done through the screens by the role that does it, and read back from the API. */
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
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const mrCard = (page: Page) => page.locator('section', { has: page.getByTestId('mr-panel') })
const mrRow = (page: Page, no: string) => page.getByTestId('mr-list').locator('tr', { hasText: no })

let mrNo = ''
test('material request: the Sharjah storekeeper asks for items; Finance approves; spare stock moves by transfer and the rest goes to suppliers for quotes', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/requests')
  await page.getByTestId('mr-new').click()
  await expect(page.getByTestId('mr-wh').locator('option')).toHaveText([/Sharjah/i]) // only his own branch's store
  await page.getByTestId('mr-purpose').fill('Al Qasimia school fit-out')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('900')
  await shot(page, '458-mr-new-by-storekeeper')
  await page.getByTestId('mr-save').click()
  await page.getByTestId('mr-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await okToast(page, /MR-.*sent for approval/)
  await expect(mrCard(page)).toContainText('Awaiting approval')
  await expect(page.getByTestId('mr-approve')).toHaveCount(0) // he cannot approve his own request
  mrNo = (await apiGet<{ rows: Row[] }>(page, '/material-requests')).rows.find(r => r.purpose === 'Al Qasimia school fit-out' && r.status === 'Awaiting approval')!.docNo
  await shot(page, '459-mr-awaiting-approval')

  // Sales has no procurement screens, and the server refuses a request from them
  await signIn(page, 'aisha')
  expect((await page.request.post('/api/material-requests', { data: { wh: 'WH-DXB-MAIN', neededBy: day(3), purpose: 'x', lines: [{ sku: 'LED-12', qty: 1 }] } })).status()).toBe(403)

  // Finance approves; Finance does not move stock, so only the quote step is offered
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/requests')
  await mrRow(page, mrNo).click()
  await page.getByTestId('mr-approve').click()
  await okToast(page, `${mrNo} approved`)
  await expect(page.getByTestId('mr-approve')).toHaveCount(0)
  await expect(page.getByTestId('mr-reject')).toHaveCount(0)
  await expect(page.getByTestId('mr-transfer')).toHaveCount(0)
  await expect(page.getByTestId('mr-rfq')).toBeVisible()
  await expect(page.getByTestId('mr-plan-LED-12')).toContainText('Buy')
  await shot(page, '460-mr-approved-plan')

  // the storekeeper moves what another warehouse can spare (if any can)
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/requests')
  await mrRow(page, mrNo).click()
  const mr = (await apiGet<{ rows: Row[] }>(page, '/material-requests')).rows.find(r => r.docNo === mrNo)!
  if (Number(mr.plan[0].transfer) > 0) {
    await page.getByTestId('mr-transfer').click()
    await okToast(page, /Draft transfer TRF-/)
    await expect(page.getByTestId('mr-transfer')).toHaveCount(0)
    await expect(page.getByTestId('mr-links')).toContainText('TRF-')
  } else await expect(page.getByTestId('mr-transfer')).toHaveCount(0)
  await expect(page.getByTestId('mr-rfq')).toHaveCount(0) // he does not buy
  await shot(page, '461-mr-transfer-raised')

  // Finance sends the rest to two suppliers for quotes
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/requests')
  await mrRow(page, mrNo).click()
  for (const box of await page.getByTestId('mr-sups').locator('input').all()) await box.uncheck()
  await page.getByTestId('mr-sups-s2').check()
  await page.getByTestId('mr-sups-s3').check()
  await page.getByTestId('mr-rfq').click()
  await okToast(page, /RFQ-.*sent to 2 suppliers/)
  await expect(mrCard(page)).toContainText('Fulfilled')
  await expect(page.getByTestId('mr-rfq')).toHaveCount(0)
  await shot(page, '462-mr-quotes-requested')
})

test('supplier quotes: Finance types each quote, sees the lowest and the scorecard, and awards; a dearer supplier needs a reason; the award raises a draft PO', async ({ page }) => {
  await signIn(page, 'arjun')
  const rfq = (await apiGet<{ rows: Row[] }>(page, '/rfqs')).rows.find(r => r.mrNo === mrNo)!
  await page.goto('/#/procurement/rfqs')
  await page.getByTestId('rfq-list').locator('tr', { hasText: rfq.docNo }).click()
  await page.getByTestId('offer-s2-LED-12').fill('21.50')
  await page.getByTestId('offer-lead-s2-LED-12').fill('5')
  await page.getByTestId('offer-save-s2-LED-12').click()
  await okToast(page, 'Quote recorded')
  await page.getByTestId('offer-s3-LED-12').fill('19.75')
  await page.getByTestId('offer-lead-s3-LED-12').fill('9')
  await page.getByTestId('offer-save-s3-LED-12').click()
  await okToast(page, 'Quote recorded')
  await expect(page.getByTestId('rfq-matrix')).toContainText('Lowest')
  await expect(page.getByTestId('rfq-grade-s2')).not.toBeEmpty()
  await shot(page, '463-rfq-quotes-compared')
  // choosing the dearer supplier needs a reason before the award button works
  await page.getByTestId('rfq-pick').selectOption('s2')
  await expect(page.getByTestId('rfq-award')).toBeDisabled()
  await page.getByTestId('rfq-reason').fill('Delivers in 5 days for the site start')
  await expect(page.getByTestId('rfq-award')).toBeEnabled()
  await shot(page, '464-rfq-award-with-reason')
  await page.getByTestId('rfq-award').click()
  await okToast(page, /Awarded\. Draft purchase order PO-/)
  await expect(page.getByTestId('rfq-awarded')).toContainText('Delivers in 5 days')
  await expect(page.getByTestId('rfq-award')).toHaveCount(0)
  await expect(page.getByTestId('offer-save-s2-LED-12')).toHaveCount(0)
  await shot(page, '465-rfq-awarded')
  // 26 Dec: a supplier's score sits under that supplier, like their total
  for (const cell of await page.getByTestId('rfq-matrix').locator('[data-testid^="rfq-grade-"]').all()) {
    const total = page.getByTestId((await cell.getAttribute('data-testid'))!.replace('grade', 'total'))
    expect(Math.abs((await cell.boundingBox())!.x - (await total.boundingBox())!.x)).toBeLessThan(2)
  }
  const after = (await apiGet<{ rows: Row[] }>(page, '/rfqs')).rows.find(r => r.id === rfq.id)!
  const po = await apiGet<Row>(page, `/purchase-orders/${after.poId}`)
  expect(po.status).toBe('draft'); expect(po.supplierId).toBe('s2'); expect(Number(po.lines[0].unitPrice)).toBe(21.5)
  // the storekeeper sees quotes but cannot price or award them
  await signIn(page, 'yousuf')
  expect((await page.request.post(`/api/rfqs/${rfq.id}/offers`, { data: { supplierId: 's2', sku: 'LED-12', price: '1', leadDays: 1 } })).status()).toBe(403)
})

test('supplier scorecards: each supplier is graded out of 100; Sales cannot see them', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/scorecards')
  const s = await apiGet<{ rows: Row[] }>(page, '/scorecards?days=365')
  if (s.rows.length) await expect(page.getByTestId('sc-table')).toContainText(s.rows[0]!.name)
  await page.getByTestId('sc-period').selectOption('90')
  await shot(page, '466-scorecards')
  await signIn(page, 'aisha')
  expect((await page.request.get('/api/scorecards')).status()).toBe(403)
})

test('letters of credit: Finance opens an LC, records the documents, settles the mill bill by trust receipt, repays it; cancels another; the storekeeper is refused', async ({ page }) => {
  await signIn(page, 'arjun')
  const mill = await apiGet<object>(page, '/suppliers/s4'), allow = await page.request.put('/api/suppliers/s4', { data: { ...mill, allowedCurrencies: ['USD'] } }); expect(allow.status(), await allow.text()).toBe(200); await page.reload()
  const ref = `ENBD/ILC/${Date.now() % 100000}`
  await page.goto('/#/procurement/lcs')
  await page.getByTestId('lc-new').click()
  await page.getByTestId('lcf-supplier').selectOption('s4')
  await page.getByTestId('lcf-bank').selectOption('1110')
  await page.getByTestId('lcf-ref').fill(ref)
  await page.getByTestId('lcf-cur').selectOption('USD')
  await page.getByTestId('lcf-amount').fill('10000')
  await page.getByTestId('lcf-rate').fill('3.6725')
  await page.getByTestId('lcf-margin').fill('15')
  await page.getByTestId('lcf-charges').fill('500')
  await shot(page, '467-lc-open-form')
  await page.getByTestId('lcf-save').click()
  await okToast(page, /LC-.*opened: margin AED 5,508\.75/)
  const lc = (await apiGet<{ lcs: Row[] }>(page, '/lcs')).lcs.find(l => l.bankRef === ref)!
  await expect(page.getByTestId('lc-new')).toBeVisible()
  await expect(page.getByTestId(`lc-settle-${lc.docNo}`)).toHaveCount(0) // documents first
  await page.getByTestId(`lc-docs-${lc.docNo}`).click()
  await okToast(page, 'Shipping documents recorded')
  await expect(page.getByTestId(`lc-docs-${lc.docNo}`)).toHaveCount(0)
  await shot(page, '468-lc-documents-received')
  // the mill's invoice, larger than the margin
  const bill = await post(page, '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `MILL-${Date.now() % 100000}`, branchId: 'BR-DXB', lines: [{ account: '6200', description: 'Imported goods', unitPrice: '20000' }] })
  await page.reload()
  await page.getByTestId(`lc-settle-${lc.docNo}`).click()
  await page.getByTestId('lcs-bill').selectOption(bill.id)
  await page.getByTestId('lcs-mode').selectOption('tr')
  await page.getByTestId('lcs-days').fill('90')
  await page.getByTestId('lcs-rate').fill('6.5')
  await expect(page.getByTestId('lcs-split')).toContainText('5,508.75 from the margin')
  await shot(page, '469-lc-settle-by-trust-receipt')
  await page.getByTestId('lcs-save').click()
  await okToast(page, /trust receipt TR-.* opened/)
  await expect(page.getByTestId('lc-list').locator('tr', { hasText: lc.docNo })).toContainText('Settled')
  await expect(page.getByTestId(`lc-cancel-${lc.docNo}`)).toHaveCount(0)
  const tr = (await apiGet<{ trs: Row[] }>(page, '/lcs')).trs.find(x => x.lcId === lc.id)!
  expect(Number(tr.amount)).toBe(Math.round((Math.min(Number(bill.total), 36725) - 5508.75) * 100) / 100)
  await shot(page, '470-lc-settled-trust-receipt-open')
  await page.getByTestId(`tr-repay-${tr.docNo}`).click()
  await okToast(page, /repaid with AED 0\.00 interest for 0 days/)
  await expect(page.getByTestId(`tr-repay-${tr.docNo}`)).toHaveCount(0)
  await expect(page.getByTestId('tr-list')).toContainText('Repaid')
  await shot(page, '471-trust-receipt-repaid')
  // a second LC, cancelled: the margin comes back
  const lc2 = await post(page, '/lcs', { supplierId: 's4', bankAccount: '1110', bankRef: ref + '-B', currency: 'AED', amountFx: '20000', rate: '1', marginPct: '10', terms: 'sight', lastShipment: day(20), expiry: day(30) })
  await page.reload()
  await page.getByTestId(`lc-cancel-${lc2.docNo}`).click()
  await expect(page.getByTestId('lc-cancel-save')).toBeDisabled()
  await page.getByTestId('lc-cancel-reason').fill('Order cancelled by the mill')
  await page.getByTestId('lc-cancel-save').click()
  await okToast(page, /cancelled: margin returned/)
  await expect(page.getByTestId(`lc-cancel-${lc2.docNo}`)).toHaveCount(0)
  await shot(page, '472-lc-cancelled')
  // the storekeeper and the salesman cannot see or open LCs
  await signIn(page, 'yousuf')
  expect((await page.request.get('/api/lcs')).status()).toBe(403)
  await page.goto('/#/procurement/lcs')
  await expect(page.getByTestId('lc-new')).toHaveCount(0)
  await shot(page, '473-lc-storekeeper-no-access')
})
