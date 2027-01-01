import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, ledger, list, post, shot, signIn, toast, today, uniq } from './acceptance-helpers'

/* Acceptance (25 Dec): QAF-007, one real month end by Finance, in order, on the month that ended last: bank, repeating
   entries, depreciation, prepaid costs, revaluation, VAT, statements, close. Then nothing can be posted into it. It needs
   a database of its own, as it closes the books. */
test.describe.configure({ mode: 'serial', timeout: 180_000 })
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
const T = today(), first = `${T.slice(0, 8)}01`
const shift = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10)
const END = shift(first, -1), MONTH = END.slice(0, 7), on = (d: string) => `${MONTH}-${d}`
const quarterMid = (() => { const q = Math.floor((Number(END.slice(5, 7)) - 1) / 3); return q ? `${END.slice(0, 4)}-${String(q * 3 - 1).padStart(2, '0')}-15` : `${Number(END.slice(0, 4)) - 1}-11-15` })()
const said = async (page: Page, re: RegExp) => { await expect(toast(page)).toContainText(re); await expect(toast(page)).not.toHaveClass(/err/) }
const near = (a: number, b: number, why: string) => expect(Math.abs(a - b), `${why}: ${a} and ${b}`).toBeLessThan(0.011)
const plAt = async (page: Page, account: string) => { const r = (await list(page, `/trial-balance?to=${END}`)).find(x => x.code === account); return r ? Number(r.balanceDebit) - Number(r.balanceCredit) : 0 }

test('a month of data (Owner): sales, a purchase bill, a receipt, a euro invoice, one earlier quarter', async ({ page }) => {
  await signIn(page, 'layla'); const n = uniq()
  const c = await post(page, '/customers', { name: `Month End Buyer ${n}`, city: 'Dubai', country: 'AE', vatTreatment: 'standard', creditDays: 30, creditLimit: '0' })
  const early = await post(page, '/customers', { name: `Last Quarter Buyer ${n}`, city: 'Dubai', country: 'AE', vatTreatment: 'standard' })
  await post(page, '/sales-invoices', { customerId: early.id, wh: 'WH-DXB-MAIN', date: quarterMid, lines: [{ sku: 'LED-12', qty: 3 }] })
  const inv = await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', date: on('10'), lines: [{ sku: 'LED-12', qty: 10 }] })
  await post(page, '/customer-receipts', { customerId: c.id, date: on('20'), bankAccount: '1110', amount: '100', allocations: [{ invoiceId: inv.id, amount: '100' }] })
  for (const [d, rate] of [[on('05'), '4.00'], [END, '4.30']]) expect((await page.request.put('/api/fx-rates', { data: { currency: 'EUR', date: d, rate } })).ok()).toBe(true)
  const de = await post(page, '/customers', { name: `Rhein Handel ${n}`, currency: 'EUR', vatTreatment: 'zero', country: 'DE', creditDays: 60, creditLimit: '0' })
  await post(page, '/sales-invoices', { customerId: de.id, wh: 'WH-DXB-MAIN', date: on('05'), lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }], fx: { currency: 'EUR', rate: '4.00', pricesIn: 'currency' } })
  await post(page, '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `ME-${n}`, branchId: 'BR-DXB', date: on('12'), lines: [{ account: '6100', description: 'Warehouse rent', unitPrice: '100' }] })
})
test('1 Bank: Finance ticks what the statement shows and enters its closing balance at the month end', async ({ page }) => {
  await signIn(page, 'arjun')
  await go(page, '/#/finance/period-close'); await page.getByTestId('close-through').fill(END); await expect(page.getByTestId('close-checks').locator('li.bad').first()).toBeVisible(); await expect(page.getByTestId('close-lock-btn')).toBeDisabled(); await shot(page, 'QAF-007-01-checklist-before')
  await go(page, '/#/finance/bank'); await page.getByTestId('bank-1110').click()
  await page.locator('main input[type=date]').first().fill(END); await page.locator('main input[type=date]').first().blur()
  await page.locator('[data-testid^="clr-"]').first().click(); await page.getByTestId('stmt-balance').fill('100'); await page.getByTestId('stmt-balance').blur()
  await expect(page.getByTestId('rec-diff')).toContainText('Reconciled'); await shot(page, 'QAF-007-02-bank-reconciled')
  const r = (await list(page, '/bank-recs')).find(x => x.account === '1110')!; expect(r.statementDate).toBe(END)
})
test('2 Repeating entries: a monthly bill is due for the month and is created once', async ({ page }) => {
  await signIn(page, 'arjun')
  await post(page, '/recurring', { name: 'Warehouse rent', kind: 'bill', frequency: 'Monthly', start: on('01'), end: END, branchId: 'BR-DXB', supplierId: 's4', account: '6100', net: '500' })
  await go(page, '/#/finance/recurring'); await expect(page.getByTestId('rec-due')).toContainText('1'); await shot(page, 'QAF-007-03-recurring-due')
  await page.getByTestId('rec-run-due').click(); await expect(page.getByTestId('rec-run-due')).toHaveCount(0); await shot(page, 'QAF-007-04-recurring-created')
  near(await plAt(page, '6100'), 600, 'rent of the month')
})
test('3 Depreciation: an asset bought earlier is added and the month is charged once', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/assets'); await page.getByTestId('asset-new').click()
  const d = drawer(page); await d.getByTestId('asset-name').fill('Forklift'); await d.getByTestId('asset-account').selectOption('1500'); await d.getByTestId('asset-branch').selectOption('BR-DXB'); await d.getByTestId('asset-date').fill(quarterMid); await d.getByTestId('asset-cost-in').fill('6000'); await d.getByTestId('asset-life').fill('60')
  await shot(page, 'QAF-007-05-asset'); await d.getByTestId('asset-save').click(); await said(page, /AST-|added/)
  await go(page, '/#/finance/assets'); await page.getByTestId('dep-month').fill(MONTH); await page.getByTestId('dep-run').click(); await said(page, /epreciation/); await expect(page.getByTestId('dep-run')).toHaveCount(0); await shot(page, 'QAF-007-06-depreciation-posted')
  near(await plAt(page, '6950'), 100, 'depreciation')
})
test('4 Prepaid costs: insurance paid for a year is charged for the month', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/amortization'); await page.getByTestId('amz-new').click()
  await page.getByTestId('amz-name').fill('Insurance'); await page.getByTestId('amz-account').selectOption('6100'); await page.getByTestId('amz-amount').fill('1200'); await page.getByTestId('amz-start').fill(MONTH); await page.getByTestId('amz-months').fill('12')
  const br = page.getByTestId('amz-branch'); if (await br.isVisible().catch(() => false)) await br.selectOption('BR-DXB')
  await shot(page, 'QAF-007-07-prepaid'); await page.getByTestId('amz-save').click(); await expect(toast(page)).not.toHaveClass(/err/)
  await go(page, '/#/finance/amortization'); await page.getByTestId('amz-month').fill(MONTH); await page.getByTestId('amz-run').click(); await expect(toast(page)).toContainText(/mortiz/); await expect(toast(page)).not.toHaveClass(/err/); await shot(page, 'QAF-007-08-prepaid-charged')
  near(await plAt(page, '6100'), 700, 'rent and the month of insurance'); if (await page.getByTestId('amz-run').count()) await expect(page.getByTestId('amz-run')).toBeDisabled()
})
test('5 Revaluation at the month end', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/fx-revaluation'); await page.getByTestId('rv-date').fill(END); await shot(page, 'QAF-007-09-revaluation')
  await page.getByTestId('rv-post').click(); await expect(toast(page)).toBeVisible(); await expect(toast(page)).not.toHaveClass(/err/); await shot(page, 'QAF-007-09b-revaluation-posted')
  near(await plAt(page, '4310'), -30, 'gain on 100 euro, from 4.00 to 4.30')
})
test('6 VAT: the quarter that ended is filed and paid', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/vat')
  const v = await page.getByTestId('vat-period').locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value)); const q = `${quarterMid.slice(0, 4)}Q${Math.floor((Number(quarterMid.slice(5, 7)) - 1) / 3) + 1}`; expect(v).toContain(q)
  // a month that ends a quarter (December) closes only when that quarter is filed too
  if (Number(END.slice(5, 7)) % 3 === 0) { await page.getByTestId('vat-period').selectOption(`${END.slice(0, 4)}Q${Number(END.slice(5, 7)) / 3}`); await page.getByTestId('vat-file').click(); await said(page, /filed/); await expect(page.getByTestId('vat-file')).toHaveCount(0) }
  await page.getByTestId('vat-period').selectOption(q); await shot(page, 'QAF-007-10-vat'); await page.getByTestId('vat-file').click(); await said(page, /filed/); await expect(page.getByTestId('vat-file')).toHaveCount(0)
  await page.getByTestId('vat-pay').click(); await said(page, /paid to the FTA/); await expect(page.getByTestId('vat-pay')).toHaveCount(0); await shot(page, 'QAF-007-11-vat-filed-paid')
})
test('7 Statements: the trial balance balances, and profit and loss and the balance sheet open', async ({ page }) => {
  await signIn(page, 'arjun'); const tb = await get(page, `/trial-balance?to=${END}`); near(Number(tb.totals.debit), Number(tb.totals.credit), 'trial balance')
  for (const t of ['trial-balance', 'pnl', 'balance-sheet']) { await go(page, '/#/finance/financial-statements'); await page.getByTestId(`fs-tab-${t}`).click(); await page.waitForTimeout(300); await expect(page.locator('main')).not.toContainText(/oes not balance|ut of balance|NaN/); await shot(page, `QAF-007-12-${t}`) }
})
test('8 Close: every check is green, the month closes, and no role can post into it', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/period-close'); await page.getByTestId('close-through').fill(END); await page.waitForTimeout(500); await shot(page, 'QAF-007-13-checklist')
  await expect(page.getByTestId('close-checks').locator('li.bad')).toHaveCount(0); await page.getByTestId('close-lock-btn').click(); await said(page, /Books closed through/); await expect(page.getByTestId('close-lock-btn')).toHaveCount(0); await shot(page, 'QAF-007-14-closed')
  await signIn(page, 'layla'); const cust = (await list(page, '/customers'))[0]!, bank0 = await ledger(page, '1110')
  for (const [path, data] of [
    ['/journals', { narration: 'Late accrual', branchId: 'BR-DXB', date: on('15'), lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] }],
    ['/sales-invoices', { customerId: cust.id, wh: 'WH-DXB-MAIN', date: on('15'), lines: [{ sku: 'LED-12', qty: 1 }] }],
    ['/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `LATE-${uniq()}`, branchId: 'BR-DXB', date: on('15'), lines: [{ account: '6100', description: 'Late', unitPrice: '10' }] }],
    ['/customer-receipts', { customerId: cust.id, branchId: 'BR-DXB', date: on('15'), bankAccount: '1110', amount: '5', allocations: [] }],
    ['/adjustments', { wh: 'WH-DXB-MAIN', date: on('15'), reason: 'found', lines: [{ sku: 'LED-12', qty: 1, unitCost: 10 }] }],
  ] as const) { const r = await page.request.post('/api' + path, { data }); console.log(path, r.status(), (await r.text()).slice(0, 160)); expect(r.status(), path).toBeGreaterThanOrEqual(400) }
  near(await ledger(page, '1110'), bank0, 'nothing was posted')
})
